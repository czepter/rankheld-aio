import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  hidingAmounts,
  shownEstimate,
  agreedCeiling,
} from "#server/services/spend/owner-amounts";
import type { ShownAmounts } from "~~/shared/utils/cost-estimate";
import { createId } from "@paralleldrive/cuid2";

import { componentLogger } from "#server/infra/logger";
import { isDataForSeoConfigured } from "#server/infra/provider/dataforseo-http";
import { getRedis } from "#server/infra/redis";
import * as serpPreviewRepo from "#server/repositories/serp-preview.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import {
  getLocationByCode,
  listLanguages,
} from "#server/services/dataforseo/reference-data";
import { ServiceError, isUniqueViolation } from "#server/services/errors";
import type { Actor } from "#server/services/context";
import { publishProjectEvent } from "#server/services/events/project-events";
import { requireProjectAccess } from "#server/services/projects/access";
import { adjustPostedSerpTaskCost } from "#server/services/provider/task-ledger";
import { ProviderError } from "#server/services/provider/errors";
import { postQueuedTasks } from "#server/services/provider/queued-post";
import { projectDomain } from "#server/services/serp/constants";
import { resolveGotoPayload } from "#server/services/serp/import";
import { classifyParsedPayload } from "#server/services/serp/measurement";
import { getInstanceSetting } from "#server/services/settings/instance-settings";
import {
  DataForSeoSerpProvider,
  SERP_TASK_POST_PATH,
  comparableDomain,
  getTaskStatus,
  hasGotoUrls,
  parseSerpPayload,
  taskEchoedTag,
} from "#server/workers/lib/serp/dataforseo";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import { ZERO_COST_ESTIMATE } from "~~/shared/utils/cost-estimate";
import {
  canonicalLanguageCode,
  sameLanguageCode,
} from "~~/shared/utils/language-code";
import { PROVIDER_FEATURES } from "~~/shared/utils/provider-features";
import {
  serpTaskUsd,
  hasSerpOperator,
} from "~~/shared/utils/serp-cost-estimate";
import {
  isSerpKeywordDevice,
  normalizeSerpKeyword,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";
import {
  SERP_PREVIEW_CLOSE_AFTER_MS,
  SERP_PREVIEW_GIVE_UP_MS,
  SERP_PREVIEW_MAX_KEYWORD_LENGTH,
  SERP_PREVIEW_MAX_PENDING,
  SERP_PREVIEW_MAX_READS,
  SERP_PREVIEW_ORPHAN_MS,
  SERP_PREVIEW_RETENTION_DAYS,
  SERP_PREVIEW_STALE_MS,
  SERP_PREVIEW_SWEEP_LIMIT,
  buildSerpPreviewTag,
  closeSerpPreviewState,
  fuseSerpReads,
  isSerpPreviewDepth,
  isUsableReadState,
  parseSerpPreviewTag,
  serpPreviewEstimate,
  type FusedSerpRow,
  type SerpPreviewDepth,
  type SerpPreviewReadState,
} from "~~/shared/utils/serp-preview";

import type {
  SerpFeatureFlag,
  SerpFeatureItem,
  SerpResultItem,
} from "~~/shared/types/serp-rankings";
import type {
  SerpPreviewDto,
  SerpPreviewEstimateDto,
  SerpPreviewListItemDto,
  SerpPreviewRequestBody,
  SerpPreviewRowDto,
  StartSerpPreviewDto,
} from "~~/shared/types/serp-preview";
import type { SerpFetchInput } from "#server/workers/lib/serp/provider";
import type {
  SerpPreviewListRow,
  SerpPreviewReadRow,
  SerpPreviewRow,
} from "#server/repositories/serp-preview.repo";

const log = componentLogger("serpPreview");

const FEATURE = "serp_preview" as const;

/** A posted read is pulled by `GET` once it is this old ... */
const PULL_AFTER_MS = 90_000;
/** ... and at most once per this many seconds per preview. */
const PULL_EVERY_SECONDS = 60;
/** DataForSEO task codes for "handed to the queue" and "in the queue": not an answer yet. */
const IN_FLIGHT_STATUS_CODES = new Set([40601, 40602]);
const DATAFORSEO_SUCCESS_STATUS_CODE = 20000;

// ── request ────────────────────────────────────────────────────────────

type NormalizedRequest = {
  keyword: string;
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
  depth: SerpPreviewDepth;
  reads: number;
};

/** The most reads the instance allows right now. */
async function maxReads(): Promise<number> {
  const configured = await getInstanceSetting("research.serpPreview.maxReads");
  return Math.min(SERP_PREVIEW_MAX_READS, Math.max(1, configured));
}

function badRequest(message: string, code: string): ServiceError {
  return new ServiceError(400, message, { code });
}

/**
 * Validates and normalises a request. The keyword goes through the same
 * normaliser as tracked keywords, so "Hochzeit  Location" and "hochzeit
 * location" are one request key.
 */
async function normalizeRequest(
  body: SerpPreviewRequestBody,
): Promise<NormalizedRequest> {
  const keyword = typeof body.keyword === "string" ? body.keyword.trim() : "";
  if (
    keyword.length === 0 ||
    keyword.length > SERP_PREVIEW_MAX_KEYWORD_LENGTH
  ) {
    throw badRequest(
      `The keyword must be 1 to ${SERP_PREVIEW_MAX_KEYWORD_LENGTH} characters`,
      "invalid_keyword",
    );
  }
  const normalizedKeyword = normalizeSerpKeyword(keyword);
  if (normalizedKeyword.length === 0) {
    throw badRequest("The keyword is empty", "invalid_keyword");
  }
  if (!Number.isInteger(body.locationCode) || body.locationCode <= 0) {
    throw badRequest(
      "locationCode must be a positive integer",
      "invalid_market",
    );
  }
  // The market must be one the provider lists, and goes out in the provider's
  // own spelling of the language code.
  const requestedLanguage =
    typeof body.languageCode === "string"
      ? canonicalLanguageCode(body.languageCode)
      : "";
  const [location, languages] = await Promise.all([
    getLocationByCode(body.locationCode),
    listLanguages(),
  ]);
  if (!location) {
    throw badRequest("locationCode is not a known location", "invalid_market");
  }
  const language = languages.find((entry) =>
    sameLanguageCode(entry.languageCode, requestedLanguage),
  );
  if (!language) {
    throw badRequest("languageCode is not a known language", "invalid_market");
  }
  const device = body.device ?? "desktop";
  if (!isSerpKeywordDevice(device)) {
    throw badRequest("device must be desktop or mobile", "invalid_device");
  }
  const depth = body.depth ?? 10;
  if (!isSerpPreviewDepth(depth)) {
    throw badRequest("depth must be 10 or 100", "invalid_depth");
  }
  const limit = await maxReads();
  const reads = body.reads ?? 1;
  if (!Number.isInteger(reads) || reads < 1 || reads > limit) {
    throw badRequest(`reads must be 1 to ${limit}`, "invalid_reads");
  }
  return {
    keyword,
    normalizedKeyword,
    locationCode: body.locationCode,
    languageCode: language.languageCode,
    device,
    depth,
    reads,
  };
}

function keyOf(projectId: number, request: NormalizedRequest) {
  return {
    projectId,
    normalizedKeyword: request.normalizedKeyword,
    locationCode: request.locationCode,
    languageCode: request.languageCode,
    device: request.device,
    depth: request.depth,
  };
}

// ── DTO ────────────────────────────────────────────────────────────────

type StoredResult = {
  rows: FusedSerpRow[];
  features: SerpFeatureFlag[];
  featureItems: SerpFeatureItem[];
};

function readStoredResult(value: unknown): StoredResult {
  if (typeof value !== "object" || value === null) {
    return { rows: [], features: [], featureItems: [] };
  }
  const record = value as Partial<StoredResult>;
  return {
    rows: Array.isArray(record.rows) ? record.rows : [],
    features: Array.isArray(record.features) ? record.features : [],
    featureItems: Array.isArray(record.featureItems) ? record.featureItems : [],
  };
}

function domainMatches(domain: string, needle: string): boolean {
  const candidate = comparableDomain(domain);
  return candidate === needle || candidate.endsWith(`.${needle}`);
}

function isAggregator(domain: string): boolean {
  const normalized = comparableDomain(domain);
  return AGGREGATOR_DOMAIN_BLOCKLIST.some(
    (blocked) => normalized === blocked || normalized.endsWith(`.${blocked}`),
  );
}

/**
 * The fused result of the usable reads, uncut: the cut to the requested depth
 * happens when the preview is shown, after the own rank is taken from all rows.
 */
function resultFromReads(reads: readonly SerpPreviewReadRow[]): StoredResult {
  const usable = reads.filter((read) =>
    isUsableReadState(read.state as SerpPreviewReadState),
  );
  const first: SerpPreviewReadRow | undefined = usable[0];
  return {
    rows: fuseSerpReads(
      usable.map((read) => (read.items ?? []) as SerpResultItem[]),
      undefined,
      undefined,
      comparableDomain,
    ),
    // Features and the similar-sites block come from the first usable read and are not fused.
    features: (first?.features ?? []) as SerpFeatureFlag[],
    featureItems: (first?.featureItems ?? []) as SerpFeatureItem[],
  };
}

async function toDto(
  actor: Actor,
  project: { id: number; rootUrl: string | null },
  preview: SerpPreviewRow,
  now: Date,
): Promise<SerpPreviewDto> {
  const ownDomain = comparableDomain(projectDomain(project.rootUrl ?? ""));
  // Read now, not stored: a competitor added after the preview is highlighted on reopening.
  const competitors = await trackedCompetitorRepo.listByProject(project.id);
  const showAmounts = await amountsVisibleTo(actor);
  // While reads are open the rows are fused from the ones that arrived, so a
  // slow read does not hide results that are already paid for.
  const provisional = preview.state === "pending";
  const stored = provisional
    ? resultFromReads(await serpPreviewRepo.listReads(preview.id))
    : readStoredResult(preview.result);
  const allRows: SerpPreviewRowDto[] = stored.rows.map((row) => {
    const competitor = competitors.find((entry) =>
      domainMatches(row.domain, comparableDomain(entry.domain)),
    );
    return {
      ...row,
      isOwn: ownDomain !== "" && domainMatches(row.domain, ownDomain),
      isCompetitor: competitor !== undefined,
      competitorLabel: competitor
        ? (competitor.label ?? competitor.domain)
        : null,
      isAggregatorDomain: isAggregator(row.domain),
    };
  });
  // From all fused rows, before the cut: the own domain may rank below the top N.
  const ownRank =
    allRows.filter((row) => row.isOwn).sort((a, b) => a.rank - b.rank)[0]
      ?.rank ?? null;
  const rows = allRows.slice(0, preview.depth);
  const finished = preview.state === "done" || preview.state === "partial";
  const expired =
    preview.expiresAt !== null && preview.expiresAt.getTime() <= now.getTime();
  return {
    cuid: preview.cuid,
    state: preview.state,
    keyword: preview.keyword,
    market: {
      locationCode: preview.locationCode,
      languageCode: preview.languageCode,
    },
    device: preview.device,
    depth: preview.depth as SerpPreviewDepth,
    readsRequested: preview.readsRequested,
    readsOk: preview.readsOk,
    readsFailed: preview.readsFailed,
    rows,
    features: stored.features,
    featureItems: stored.featureItems,
    ownDomain,
    ownRank,
    competitors: competitors.map((entry) => ({
      domain: entry.domain,
      label: entry.label,
    })),
    chargedUsd: showAmounts ? preview.chargedUsd : null,
    provisional: provisional && rows.length > 0,
    failureReason: preview.failureReason,
    cached: finished && !expired,
    expired: preview.state !== "pending" && expired,
    createdAt: preview.createdAt.toISOString(),
    completedAt: preview.completedAt?.toISOString() ?? null,
    expiresAt: preview.expiresAt?.toISOString() ?? null,
  };
}

function toListItem(preview: SerpPreviewListRow): SerpPreviewListItemDto {
  return {
    cuid: preview.cuid,
    keyword: preview.keyword,
    market: {
      locationCode: preview.locationCode,
      languageCode: preview.languageCode,
    },
    device: preview.device,
    depth: preview.depth as SerpPreviewDepth,
    state: preview.state,
    readsRequested: preview.readsRequested,
    readsOk: preview.readsOk,
    createdAt: preview.createdAt.toISOString(),
    completedAt: preview.completedAt?.toISOString() ?? null,
  };
}

// ── estimate, start, read ──────────────────────────────────────────────

/**
 * What a preview would cost now, without writing anything or calling the
 * provider. A stored fresh preview or a pending one with the same key answers
 * the request, so it estimates 0 and names the preview.
 */
export async function estimateSerpPreview(
  actor: Actor,
  projectCuid: string,
  body: SerpPreviewRequestBody,
): Promise<ShownAmounts<SerpPreviewEstimateDto>> {
  return shownEstimate(actor, await priceSerpPreview(actor, projectCuid, body));
}

async function priceSerpPreview(
  actor: Actor,
  projectCuid: string,
  body: SerpPreviewRequestBody,
): Promise<SerpPreviewEstimateDto> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const request = await normalizeRequest(body);
  const key = keyOf(project.id, request);
  const limit = await maxReads();

  const pending = await serpPreviewRepo.findPendingByKey(key);
  const fresh =
    body.refresh === true
      ? undefined
      : await serpPreviewRepo.findFreshByKey(key, new Date());
  const existing = pending ?? fresh;
  if (existing) {
    return {
      ...ZERO_COST_ESTIMATE,
      units: request.reads,
      assumptions: [{ key: pending ? "pending" : "cached" }],
      cached: true,
      previewCuid: existing.cuid,
      maxReads: limit,
    };
  }
  return {
    ...serpPreviewEstimate({
      keyword: request.normalizedKeyword,
      depth: request.depth,
      reads: request.reads,
    }),
    cached: false,
    previewCuid: null,
    maxReads: limit,
  };
}

/** Tells `startSerpPreview` that a parallel request created the same pending preview first. */
class PendingExists extends Error {}

function tooManyPending(): ServiceError {
  return new ServiceError(
    429,
    `A project may have at most ${SERP_PREVIEW_MAX_PENDING} pending previews`,
    { code: "too_many_pending", limit: SERP_PREVIEW_MAX_PENDING },
  );
}

/**
 * Starts a preview, or returns the one that already answers the request: a
 * pending preview with the same key, or a finished one inside its 12 hours
 * (cost 0, nothing posted, no reservation). Otherwise reserves the money, posts
 * all reads in one `task_post` and returns the new pending preview.
 */
export async function startSerpPreview(
  actor: Actor,
  projectCuid: string,
  body: SerpPreviewRequestBody,
  source: "ui" | "mcp" = "ui",
): Promise<StartSerpPreviewDto> {
  return hidingAmounts(actor, () =>
    startPreview(actor, projectCuid, body, source),
  );
}

async function startPreview(
  actor: Actor,
  projectCuid: string,
  body: SerpPreviewRequestBody,
  source: "ui" | "mcp",
): Promise<StartSerpPreviewDto> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const request = await normalizeRequest(body);
  const key = keyOf(project.id, request);
  const now = new Date();

  const asDto = async (
    row: SerpPreviewRow,
    created: boolean,
    cached: boolean,
  ): Promise<StartSerpPreviewDto> => ({
    created,
    cached,
    preview: await toDto(actor, project, row, new Date()),
  });

  const pending = await serpPreviewRepo.findPendingByKey(key);
  if (pending) return asDto(pending, false, false);
  if (body.refresh !== true) {
    const fresh = await serpPreviewRepo.findFreshByKey(key, now);
    if (fresh) return asDto(fresh, false, true);
  }

  // A first look before any money is held; the count that decides is the one
  // `prepare` takes under the project's lock.
  if (
    (await serpPreviewRepo.countPending(project.id)) >= SERP_PREVIEW_MAX_PENDING
  ) {
    throw tooManyPending();
  }

  const estimate = serpPreviewEstimate({
    keyword: request.normalizedKeyword,
    depth: request.depth,
    reads: request.reads,
  });
  const previewCuid = createId();
  const inputs: SerpFetchInput[] = Array.from(
    { length: request.reads },
    (_, index) => ({
      keyword: request.normalizedKeyword,
      locationCode: request.locationCode,
      languageCode: request.languageCode,
      device: request.device,
      depth: request.depth,
      tag: buildSerpPreviewTag(previewCuid, index + 1),
      // Only Read 1's features and featureItems are kept by `resultFromReads`;
      // Reads 2..N discard all SERP features, so avoid the async AIO surcharge.
      loadAsyncAiOverview: index === 0,
    }),
  );
  let previewId: number | null = null;

  try {
    await postQueuedTasks(
      { actor, projectCuid, feature: FEATURE },
      {
        estimate,
        maxCostUsd: await agreedCeiling(actor, body, () => estimate),
        endpoint: SERP_TASK_POST_PATH,
        fallbackTaskUsd: serpTaskUsd({
          depth: request.depth,
          hasOperator: hasSerpOperator(request.normalizedKeyword),
        }),
        async prepare() {
          try {
            // The count and the insert run under the project's lock, so
            // parallel starts cannot all pass the cap before any of them
            // has inserted.
            const row = await inTransaction(async () => {
              await serpPreviewRepo.lockProjectForStart(project.id);
              if (
                (await serpPreviewRepo.countPending(project.id)) >=
                SERP_PREVIEW_MAX_PENDING
              ) {
                throw tooManyPending();
              }
              const created = await serpPreviewRepo.insertPreview({
                cuid: previewCuid,
                projectId: project.id,
                requestedByUserId: typeof actor === "string" ? actor : null,
                source,
                keyword: request.keyword,
                normalizedKeyword: request.normalizedKeyword,
                locationCode: request.locationCode,
                languageCode: request.languageCode,
                device: request.device,
                depth: request.depth,
                readsRequested: request.reads,
                expectedUsd: estimate.expectedUsd,
              });
              // The reads exist before anything is sent, without task ids: a
              // late result is matched by its tag (preview cuid + seq) even
              // when the answer to the post is lost.
              await serpPreviewRepo.insertReads(
                inputs.map((_, index) => ({
                  previewId: created.id,
                  seq: index + 1,
                  state: "posted" as const,
                })),
              );
              return created;
            });
            previewId = row.id;
          } catch (error) {
            // A parallel request created the pending preview first: this one
            // posts nothing and answers with that one.
            if (isUniqueViolation(error)) throw new PendingExists();
            throw error;
          }
        },
        post: async () => {
          const posted = await new DataForSeoSerpProvider().enqueue(inputs);
          // One slot per input, in order; a short answer leaves the rest without an id.
          return inputs.map((_, index) => ({
            providerTaskId: posted[index]?.providerTaskId ?? null,
            costUsd: posted[index]?.costUsd ?? null,
            rejectedStatusCode: posted[index]?.rejectedStatusCode,
          }));
        },
        async record(result) {
          // An unconfirmed post has no answer: the reads stay posted, without
          // ids, and wait for their tag to turn up.
          if (!result.unconfirmed) {
            const now = new Date();
            await serpPreviewRepo.applyPostedSlots(
              previewId!,
              result.slots.map((slot, index) => ({ seq: index + 1, ...slot })),
              now,
            );
            if (result.slots.every((slot) => slot.providerTaskId === null)) {
              // Nothing was accepted: the preview is over at once.
              await serpPreviewRepo.failPendingPreview(
                previewId!,
                result.slots.some((slot) => slot.rejectedStatusCode)
                  ? "rejected"
                  : "not_posted",
                now,
              );
            }
          }
          await serpPreviewRepo.setPostedCost(
            previewId!,
            { costUsd: result.actualUsd, chargedUsd: result.chargedUsd },
            result.reservationId,
          );
        },
        // Nothing was posted. The row stays, as `failed` with a reason: a
        // parallel request may already have been handed this preview.
        async rollback() {
          if (previewId !== null) {
            await serpPreviewRepo.failPendingPreview(
              previewId,
              "not_posted",
              new Date(),
            );
          }
        },
      },
    );
  } catch (error) {
    if (error instanceof PendingExists) {
      const existing = await serpPreviewRepo.findPendingByKey(key);
      if (existing) return asDto(existing, false, false);
    }
    // Whatever stopped the start after the preview row was created leaves the
    // row as failed rather than deleting it (a no-op after `rollback`). Not a
    // post that may have been billed: those tasks may still deliver, so the
    // preview stays pending with its reads.
    const mayBeBilled = error instanceof ProviderError && error.possiblyBilled;
    if (previewId !== null && !mayBeBilled) {
      await serpPreviewRepo
        .failPendingPreview(previewId, "start_failed", new Date())
        .catch(() => undefined);
    }
    throw error;
  }

  // Slots the provider answered without an id are already `failed`; this
  // brings the counters of the new preview up to date.
  await closeSerpPreviewIfComplete(previewId!);
  const row = await serpPreviewRepo.findById(previewId!);
  // The project was deleted while the tasks were being posted; the cost is
  // booked at instance level and there is nothing left to show.
  if (!row) throw new ServiceError(404, "Project not found");
  return asDto(row, true, false);
}

/**
 * The stored preview, with its highlighting computed now. A pending preview may
 * ask the provider for its posted reads: instances without a postback secret
 * still get the result while a panel is open.
 */
export async function getSerpPreview(
  actor: Actor,
  projectCuid: string,
  previewCuid: string,
): Promise<SerpPreviewDto> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const preview = await serpPreviewRepo.findByCuid(project.id, previewCuid);
  if (!preview) throw new ServiceError(404, "Preview not found");
  if (preview.state === "pending") {
    await requestPendingPull(preview).catch((error) =>
      log.warn({ err: error }, "could not ask for the posted reads"),
    );
  }
  return toDto(actor, project, preview, new Date());
}

export async function listSerpPreviews(
  actor: Actor,
  projectCuid: string,
  limit = 20,
): Promise<SerpPreviewListItemDto[]> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const capped = Math.min(50, Math.max(1, Math.trunc(limit)));
  return (await serpPreviewRepo.listRecent(project.id, capped)).map(toListItem);
}

/**
 * One row per fused result of a stored preview, for the export. Reads the
 * stored rows only: never pays, never calls the provider.
 */
export async function exportSerpPreviewRows(
  actor: Actor,
  projectCuid: string,
  previewCuid: string,
): Promise<{ rows: SerpPreviewRowDto[]; date: Date; total: number }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const preview = await serpPreviewRepo.findByCuid(project.id, previewCuid);
  if (!preview) throw new ServiceError(404, "Preview not found");
  const dto = await toDto(actor, project, preview, new Date());
  return {
    rows: dto.rows,
    date: preview.completedAt ?? preview.createdAt,
    total: dto.rows.length,
  };
}

// ── delivery: postback, pull, sweeps ───────────────────────────────────

async function enqueueImportJob(providerTaskId: string): Promise<void> {
  const { queues } = await import("#server/workers/queues");
  // The job id dedupes a postback and a pull of the same task within the same
  // minute. Finished jobs stay in the queue for a day, so the minute is part of
  // the id: a pull a minute later (the task was not ready yet) still runs.
  const minute = Math.floor(Date.now() / 60_000);
  await queues.serpPreviewImport.add(
    "serp-preview-import",
    { providerTaskId, triggeredBy: "serp-preview" },
    { jobId: `serp-preview-import-${providerTaskId}-${minute}` },
  );
}

/**
 * The postback route's only job for a preview payload: hand the task id to a
 * worker and answer 200. Fetching, resolving goto links and parsing take too
 * long for the request.
 */
export async function acceptPreviewPostback(
  providerTaskId: string | null,
): Promise<{ queued: boolean }> {
  if (!providerTaskId) return { queued: false };
  await enqueueImportJob(providerTaskId);
  return { queued: true };
}

/**
 * Asks a worker to fetch the posted reads of a pending preview that are older
 * than 90 seconds, at most once a minute per preview. The `task_get` itself is
 * free according to the existing sweeps; that is not verified.
 */
async function requestPendingPull(preview: SerpPreviewRow): Promise<void> {
  if (!isDataForSeoConfigured()) return;
  const posted = await serpPreviewRepo.listPostedReads(preview.id);
  const due = posted.filter(
    (read) =>
      read.providerTaskId !== null &&
      Date.now() - read.postedAt.getTime() >= PULL_AFTER_MS,
  );
  if (due.length === 0) return;
  const claimed = await getRedis().set(
    `serp-preview:pull:${preview.cuid}`,
    "1",
    "EX",
    PULL_EVERY_SECONDS,
    "NX",
  );
  if (claimed !== "OK") return;
  for (const read of due) await enqueueImportJob(read.providerTaskId!);
}

export type PreviewImportOutcome =
  | { ok: true; state: "ok" | "partial" | "empty" | "failed" }
  | {
      ok: false;
      reason:
        | "not-preview"
        | "unknown-task"
        | "tag-mismatch"
        | "already-final"
        | "not-ready";
      statusCode?: number;
    };

/**
 * A read that is final already: nothing to store. But a preview still pending
 * with every read final was left behind by a crash between storing the read
 * and closing the preview, so the delivery closes it now instead of waiting
 * for the sweep.
 */
async function alreadyFinal(read: {
  previewId: number;
  previewState: string;
}): Promise<PreviewImportOutcome> {
  if (read.previewState === "pending") await afterReadStored(read.previewId);
  return { ok: false, reason: "already-final" };
}

/**
 * Imports the answer of one preview task. The only importer of preview tags:
 * `importSerpResult` refuses them (`preview-task`). Idempotent: a read that is
 * already final is left alone, so a postback and a sweep write once.
 *
 * A converter error while resolving goto links propagates and nothing is
 * written; the read stays `posted` and the next sweep retries it.
 */
export async function importSerpPreviewResult(
  payload: unknown,
): Promise<PreviewImportOutcome> {
  const tag = parseSerpPreviewTag(taskEchoedTag(payload));
  if (!tag) return { ok: false, reason: "not-preview" };
  const providerTaskId = parseSerpPayload(payload).providerTaskId;
  if (!providerTaskId) return { ok: false, reason: "unknown-task" };

  let read = await serpPreviewRepo.findReadByProviderTaskId(providerTaskId);
  if (!read) {
    // The answer to the post was lost: the task id was never stored. The tag
    // names the read; bind the id to it.
    const byTag = await serpPreviewRepo.findReadByTag(tag.previewCuid, tag.seq);
    if (!byTag || byTag.providerTaskId !== null || byTag.state !== "posted") {
      return { ok: false, reason: "unknown-task" };
    }
    if (!(await serpPreviewRepo.bindTaskId(byTag.id, providerTaskId))) {
      return { ok: false, reason: "unknown-task" };
    }
    read = { ...byTag, providerTaskId, previewCuid: tag.previewCuid };
  }
  if (read.previewCuid !== tag.previewCuid) {
    return { ok: false, reason: "tag-mismatch" };
  }
  if (read.state !== "posted") return alreadyFinal(read);

  const { statusCode } = getTaskStatus(payload);
  if (statusCode !== null && statusCode !== DATAFORSEO_SUCCESS_STATUS_CODE) {
    if (IN_FLIGHT_STATUS_CODES.has(statusCode)) {
      return { ok: false, reason: "not-ready", statusCode };
    }
    // A terminal provider error: the read has no result, and the preview moves on.
    const stored = await serpPreviewRepo.claimReadResult(
      read.id,
      {
        state: "failed",
        items: null,
        features: null,
        featureItems: null,
        depthFetched: null,
      },
      new Date(),
    );
    if (stored) await afterReadStored(read.previewId);
    return { ok: true, state: "failed" };
  }

  let resolved = payload;
  if (hasGotoUrls(payload)) resolved = await resolveGotoPayload(payload);
  const parsed = parseSerpPayload(resolved);
  const { classification } = classifyParsedPayload(parsed);
  const state: "ok" | "partial" | "empty" =
    classification.status === "empty"
      ? "empty"
      : classification.status === "ok"
        ? "ok"
        : "partial";

  const stored = await serpPreviewRepo.claimReadResult(
    read.id,
    {
      state,
      items: parsed.items,
      features: parsed.features,
      featureItems: parsed.featureItems,
      depthFetched: parsed.items.reduce(
        (deepest, item) => Math.max(deepest, item.rank),
        0,
      ),
    },
    new Date(),
  );
  if (!stored) return { ok: false, reason: "already-final" };

  // The result may report another cost than the post answer; carry the
  // difference to the actual cost, like for a tracked task.
  await adjustPostedSerpTaskCost(providerTaskId, parsed.cost);
  await afterReadStored(read.previewId);
  return { ok: true, state };
}

/**
 * Fetches one posted task by id (`task_get`) and imports it. What the worker
 * job, the reconcile sweep and the pull on read run.
 */
export async function importSerpPreviewTaskById(
  providerTaskId: string,
): Promise<PreviewImportOutcome> {
  const read = await serpPreviewRepo.findReadByProviderTaskId(providerTaskId);
  // A task without a stored read may be one whose id was lost (matched by its
  // tag once fetched); `importSerpPreviewResult` decides.
  if (read && read.state !== "posted") return alreadyFinal(read);
  const payload = await new DataForSeoSerpProvider().fetchSerpTaskResult(
    providerTaskId,
  );
  return importSerpPreviewResult(payload);
}

/** After a read is stored: close the preview when no read is left, and tell the panel. */
async function afterReadStored(previewId: number): Promise<void> {
  const closed = await closeSerpPreviewIfComplete(previewId);
  const preview = closed ?? (await serpPreviewRepo.findById(previewId));
  if (!preview) return;
  await publishPreviewEvent(preview);
}

async function publishPreviewEvent(preview: SerpPreviewRow): Promise<void> {
  await publishProjectEvent(
    preview.projectId,
    {
      type: "serp-preview",
      timestamp: new Date().toISOString(),
      metadata: {
        previewCuid: preview.cuid,
        state: preview.state,
        readsOk: preview.readsOk,
        readsFailed: preview.readsFailed,
        readsRequested: preview.readsRequested,
      },
    },
    { persist: false },
  );
}

/**
 * Brings a preview up to date with its reads and returns it.
 *
 * While it is pending: the counters follow the reads; when no read is posted
 * any more, or the preview has waited {@link SERP_PREVIEW_CLOSE_AFTER_MS}, it
 * closes as `done` (every read usable), `partial` (at least one) or `failed`
 * (none). A read that is still open at that point counts as not usable.
 *
 * Once closed, a read that arrives later (inside the give-up time) still
 * updates the stored result and the counters; a `failed` preview that gets a
 * usable read becomes `partial` or `done` and starts its cache lifetime then.
 *
 * Runs under the preview's row lock, so two reads arriving together settle it
 * one after the other.
 */
export async function closeSerpPreviewIfComplete(
  previewId: number,
  now: Date = new Date(),
): Promise<SerpPreviewRow | null> {
  return inTransaction(async () => {
    const preview = await serpPreviewRepo.lockForClose(previewId);
    if (!preview) return null;

    const reads = await serpPreviewRepo.listReads(previewId);
    const states = reads.map((read) => read.state as SerpPreviewReadState);
    const readsOk = states.filter(isUsableReadState).length;
    const readsFailed = states.filter(
      (state) =>
        state === "empty" || state === "failed" || state === "abandoned",
    ).length;
    const ttlMs = PROVIDER_FEATURES[FEATURE].ttlSeconds * 1000;

    if (preview.state === "pending") {
      const waitedLongEnough =
        now.getTime() - preview.createdAt.getTime() >=
        SERP_PREVIEW_CLOSE_AFTER_MS;
      const next = closeSerpPreviewState(states, { waitedLongEnough });
      if (next === "pending") {
        await serpPreviewRepo.setReadCounters(previewId, readsOk, readsFailed);
        return { ...preview, readsOk, readsFailed };
      }
      const result = resultFromReads(reads);
      const expiresAt = new Date(now.getTime() + ttlMs);
      await serpPreviewRepo.saveResult(previewId, {
        state: next,
        readsOk,
        readsFailed,
        result,
        // No read at all: the post was never recorded.
        failureReason: reads.length === 0 ? "no_reads" : undefined,
        completedAt: now,
        expiresAt,
      });
      return {
        ...preview,
        state: next,
        readsOk,
        readsFailed,
        result,
        failureReason: reads.length === 0 ? "no_reads" : null,
        completedAt: now,
        expiresAt,
      };
    }

    // Closed already: only a changed read changes anything.
    if (readsOk === preview.readsOk && readsFailed === preview.readsFailed) {
      return preview;
    }
    const next = closeSerpPreviewState(states, { waitedLongEnough: true });
    const result = resultFromReads(reads);
    // A failed preview that has a result now starts its cache lifetime.
    const revived = preview.state === "failed" && next !== "failed";
    const completedAt = revived ? now : undefined;
    const expiresAt = revived ? new Date(now.getTime() + ttlMs) : undefined;
    await serpPreviewRepo.saveResult(previewId, {
      state: next,
      readsOk,
      readsFailed,
      result,
      completedAt,
      expiresAt,
    });
    return {
      ...preview,
      state: next,
      readsOk,
      readsFailed,
      result,
      completedAt: completedAt ?? preview.completedAt,
      expiresAt: expiresAt ?? preview.expiresAt,
    };
  });
}

export type PreviewSweepResult = {
  /** Posted reads older than 30 minutes fetched by id. */
  stale: number;
  /** Reads given up on after 6 hours. */
  abandoned: number;
  /** Previews closed because of it. */
  closed: number;
  failures: number;
};

/**
 * The preview part of the reconcile run. Reads posted for more than 30 minutes
 * are fetched by id; reads still open after 6 hours become `abandoned`;
 * previews that wait for a read for over an hour close with the reads they
 * have; a pending preview without a posted read (a crash left it behind) closes
 * after a few minutes. The money was spent and recorded when the tasks were
 * posted. At most `limit` fetches and `limit` previews per run, so the sweep
 * cannot hold up the rank tracking that runs in the same job.
 */
export async function sweepSerpPreviews(
  now: Date = new Date(),
  onFailure?: (providerTaskId: string, error: unknown) => Promise<void>,
  limit: number = SERP_PREVIEW_SWEEP_LIMIT,
): Promise<PreviewSweepResult> {
  let stale = 0;
  let failures = 0;
  const giveUpBefore = new Date(now.getTime() - SERP_PREVIEW_GIVE_UP_MS);
  const staleReads = await serpPreviewRepo.listStalePostedReads(
    new Date(now.getTime() - SERP_PREVIEW_STALE_MS),
    giveUpBefore,
    limit,
  );
  for (const read of staleReads) {
    try {
      const outcome = await importSerpPreviewTaskById(read.providerTaskId!);
      if (outcome.ok) stale += 1;
    } catch (error) {
      failures += 1;
      await onFailure?.(read.providerTaskId!, error);
    }
  }

  const abandonedReads =
    await serpPreviewRepo.abandonPostedBefore(giveUpBefore);
  const toClose = [
    ...new Set([
      ...abandonedReads.previewIds,
      ...(await serpPreviewRepo.listPendingCreatedBefore(
        new Date(now.getTime() - SERP_PREVIEW_CLOSE_AFTER_MS),
        limit,
      )),
      ...(await serpPreviewRepo.listPendingWithoutPostedReads(
        new Date(now.getTime() - SERP_PREVIEW_ORPHAN_MS),
        limit,
      )),
    ]),
  ].slice(0, limit);
  let closed = 0;
  for (const previewId of toClose) {
    const before = await serpPreviewRepo.findById(previewId);
    const after = await closeSerpPreviewIfComplete(previewId, now);
    if (before?.state === "pending" && after && after.state !== "pending") {
      closed += 1;
    }
    if (after) await publishPreviewEvent(after);
  }
  return { stale, abandoned: abandonedReads.reads, closed, failures };
}

/**
 * Which of these ready provider tasks are posted reads of this instance: by
 * task id, or, for a read whose id was never stored, by its tag.
 */
export async function listOwnPreviewTaskIds(
  tasks: readonly { id: string; tag: string }[],
): Promise<Set<string>> {
  const own = await serpPreviewRepo.listPostedProviderTaskIds(
    tasks.map((task) => task.id),
  );
  for (const task of tasks) {
    if (own.has(task.id)) continue;
    const tag = parseSerpPreviewTag(task.tag);
    if (!tag) continue;
    const read = await serpPreviewRepo.findReadByTag(tag.previewCuid, tag.seq);
    if (read && read.providerTaskId === null && read.state === "posted") {
      own.add(task.id);
    }
  }
  return own;
}

/** `daily-maintenance`: previews older than 30 days are deleted, their reads with them. */
export async function purgeOldSerpPreviews(
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(
    now.getTime() - SERP_PREVIEW_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  return serpPreviewRepo.deleteOlderThan(cutoff);
}
