import { createId } from "@paralleldrive/cuid2";

import { componentLogger } from "#server/infra/logger";
import { isDataForSeoConfigured } from "#server/infra/provider/dataforseo-http";
import { getRedis } from "#server/infra/redis";
import * as serpPreviewRepo from "#server/repositories/serp-preview.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import { ServiceError, isUniqueViolation } from "#server/services/errors";
import type { Actor } from "#server/services/context";
import { publishProjectEvent } from "#server/services/events/project-events";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { adjustPostedSerpTaskCost } from "#server/services/provider/task-ledger";
import { postQueuedTasks } from "#server/services/provider/queued-post";
import { projectDomain } from "#server/services/serp/constants";
import { resolveGotoPayload } from "#server/services/serp/import";
import { classifyParsedPayload } from "#server/services/serp/measurement";
import { getInstanceSetting } from "#server/services/settings/instance-settings";
import {
  DataForSeoSerpProvider,
  SERP_TASK_POST_PATH,
  getTaskStatus,
  hasGotoUrls,
  parseSerpPayload,
  taskEchoedTag,
} from "#server/workers/lib/serp/dataforseo";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import { ZERO_COST_ESTIMATE } from "~~/shared/utils/cost-estimate";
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
  SERP_PREVIEW_GIVE_UP_MS,
  SERP_PREVIEW_MAX_KEYWORD_LENGTH,
  SERP_PREVIEW_MAX_PENDING,
  SERP_PREVIEW_MAX_READS,
  SERP_PREVIEW_RETENTION_DAYS,
  SERP_PREVIEW_STALE_MS,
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

const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i;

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
  const languageCode =
    typeof body.languageCode === "string" ? body.languageCode.trim() : "";
  if (!LANGUAGE_CODE.test(languageCode)) {
    throw badRequest("languageCode is not a language code", "invalid_market");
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
  const reads = body.reads ?? limit;
  if (!Number.isInteger(reads) || reads < 1 || reads > limit) {
    throw badRequest(`reads must be 1 to ${limit}`, "invalid_reads");
  }
  return {
    keyword,
    normalizedKeyword,
    locationCode: body.locationCode,
    languageCode: languageCode.toLowerCase(),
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

/** The domain as both sides of own-domain matching spell it. */
function comparableDomain(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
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

async function toDto(
  project: { id: number; rootUrl: string | null },
  preview: SerpPreviewRow,
  now: Date,
): Promise<SerpPreviewDto> {
  const ownDomain = comparableDomain(projectDomain(project.rootUrl ?? ""));
  // Read now, not stored: a competitor added after the preview is highlighted on reopening.
  const competitors = await trackedCompetitorRepo.listByProject(project.id);
  const stored = readStoredResult(preview.result);
  const rows: SerpPreviewRowDto[] = stored.rows.map((row) => {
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
  const ownRank =
    rows.filter((row) => row.isOwn).sort((a, b) => a.rank - b.rank)[0]?.rank ??
    null;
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
    costUsd: preview.costUsd,
    cached: finished && !expired,
    expired: preview.state !== "pending" && expired,
    createdAt: preview.createdAt.toISOString(),
    completedAt: preview.completedAt?.toISOString() ?? null,
    expiresAt: preview.expiresAt?.toISOString() ?? null,
  };
}

function toListItem(preview: SerpPreviewRow): SerpPreviewListItemDto {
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
): Promise<SerpPreviewEstimateDto> {
  const project = await requireOwnedProject(actor, projectCuid);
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
  const project = await requireOwnedProject(actor, projectCuid);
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
    preview: await toDto(project, row, new Date()),
  });

  const pending = await serpPreviewRepo.findPendingByKey(key);
  if (pending) return asDto(pending, false, false);
  if (body.refresh !== true) {
    const fresh = await serpPreviewRepo.findFreshByKey(key, now);
    if (fresh) return asDto(fresh, false, true);
  }

  if (
    (await serpPreviewRepo.countPending(project.id)) >= SERP_PREVIEW_MAX_PENDING
  ) {
    throw new ServiceError(
      429,
      `A project may have at most ${SERP_PREVIEW_MAX_PENDING} pending previews`,
      { code: "too_many_pending", limit: SERP_PREVIEW_MAX_PENDING },
    );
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
    }),
  );
  let previewId: number | null = null;

  try {
    await postQueuedTasks(
      { actor, projectCuid, feature: FEATURE },
      {
        estimate,
        maxCostUsd: body.maxCostUsd,
        endpoint: SERP_TASK_POST_PATH,
        fallbackTaskUsd: serpTaskUsd({
          depth: request.depth,
          hasOperator: hasSerpOperator(request.normalizedKeyword),
        }),
        async prepare() {
          try {
            const row = await serpPreviewRepo.insertPreview({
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
          }));
        },
        async record(result) {
          await serpPreviewRepo.insertReads(
            result.slots.map((slot, index) => ({
              previewId: previewId!,
              seq: index + 1,
              providerTaskId: slot.providerTaskId,
              state: slot.providerTaskId === null ? "failed" : "posted",
              costUsd: slot.costUsd ?? 0,
              retrievedAt: slot.providerTaskId === null ? new Date() : null,
            })),
          );
          await serpPreviewRepo.setPostedCost(
            previewId!,
            result.actualUsd,
            result.reservationId,
          );
        },
        async rollback() {
          if (previewId !== null) await serpPreviewRepo.deleteById(previewId);
        },
      },
    );
  } catch (error) {
    if (error instanceof PendingExists) {
      const existing = await serpPreviewRepo.findPendingByKey(key);
      if (existing) return asDto(existing, false, false);
    }
    // The failure that stopped the post (spend limit, provider) left no row
    // behind except a prepared preview whose post never happened.
    if (previewId !== null) {
      await serpPreviewRepo.deleteById(previewId).catch(() => undefined);
    }
    throw error;
  }

  // Slots the provider answered without an id are already `failed`; this
  // brings the counters of the new preview up to date.
  await closeSerpPreviewIfComplete(previewId!);
  const row = (await serpPreviewRepo.findById(previewId!))!;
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
  const project = await requireOwnedProject(actor, projectCuid);
  const preview = await serpPreviewRepo.findByCuid(project.id, previewCuid);
  if (!preview) throw new ServiceError(404, "Preview not found");
  if (preview.state === "pending") {
    await requestPendingPull(preview).catch((error) =>
      log.warn({ err: error }, "could not ask for the posted reads"),
    );
  }
  return toDto(project, preview, new Date());
}

export async function listSerpPreviews(
  actor: Actor,
  projectCuid: string,
  limit = 20,
): Promise<SerpPreviewListItemDto[]> {
  const project = await requireOwnedProject(actor, projectCuid);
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
  const project = await requireOwnedProject(actor, projectCuid);
  const preview = await serpPreviewRepo.findByCuid(project.id, previewCuid);
  if (!preview) throw new ServiceError(404, "Preview not found");
  const dto = await toDto(project, preview, new Date());
  return {
    rows: dto.rows,
    date: preview.completedAt ?? preview.createdAt,
    total: dto.rows.length,
  };
}

// ── delivery: postback, pull, sweeps ───────────────────────────────────

async function enqueueImportJob(providerTaskId: string): Promise<void> {
  const { queues } = await import("#server/workers/queues");
  // The id dedupes a postback and a pull for the same task.
  await queues.serpPreviewImport.add(`serp-preview-import-${providerTaskId}`, {
    providerTaskId,
    triggeredBy: "serp-preview",
  });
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

  const read = await serpPreviewRepo.findReadByProviderTaskId(providerTaskId);
  if (!read) return { ok: false, reason: "unknown-task" };
  if (read.previewCuid !== tag.previewCuid) {
    return { ok: false, reason: "tag-mismatch" };
  }
  if (read.state !== "posted") return { ok: false, reason: "already-final" };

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
  if (!read) return { ok: false, reason: "unknown-task" };
  if (read.state !== "posted") return { ok: false, reason: "already-final" };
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
 * Updates the counters of a preview and, when no read is posted any more,
 * closes it: `done` (every read usable), `partial` (at least one) or `failed`
 * (none). The fused rows and the features of the first usable read are stored
 * with it. Runs under the preview's row lock, so two reads arriving together
 * close it once. Returns the preview row after the update.
 */
export async function closeSerpPreviewIfComplete(
  previewId: number,
  now: Date = new Date(),
): Promise<SerpPreviewRow | null> {
  return inTransaction(async () => {
    const preview = await serpPreviewRepo.lockForClose(previewId);
    if (!preview || preview.state !== "pending") return preview ?? null;

    const reads = await serpPreviewRepo.listReads(previewId);
    const states = reads.map((read) => read.state as SerpPreviewReadState);
    const next = closeSerpPreviewState(states);
    const readsOk = states.filter(isUsableReadState).length;
    const readsFailed = states.filter(
      (state) =>
        state === "empty" || state === "failed" || state === "abandoned",
    ).length;

    if (next === "pending") {
      await serpPreviewRepo.setReadCounters(previewId, readsOk, readsFailed);
      return { ...preview, readsOk, readsFailed };
    }

    const usable = reads.filter((read) =>
      isUsableReadState(read.state as SerpPreviewReadState),
    );
    const first: SerpPreviewReadRow | undefined = usable[0];
    const result: StoredResult = {
      rows: fuseSerpReads(
        usable.map((read) => (read.items ?? []) as SerpResultItem[]),
        undefined,
        preview.depth,
      ),
      // Features and the similar-sites block come from the first usable read and are not fused.
      features: (first?.features ?? []) as SerpFeatureFlag[],
      featureItems: (first?.featureItems ?? []) as SerpFeatureItem[],
    };
    const ttlMs = PROVIDER_FEATURES[FEATURE].ttlSeconds * 1000;
    const expiresAt = new Date(now.getTime() + ttlMs);
    await serpPreviewRepo.closePreview(previewId, {
      state: next,
      readsOk,
      readsFailed,
      result,
      completedAt: now,
      expiresAt,
    });
    return {
      ...preview,
      state: next,
      readsOk,
      readsFailed,
      result,
      completedAt: now,
      expiresAt,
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
 * are fetched by id; reads still open after 6 hours become `abandoned` and
 * their previews close, paying for the posted tasks (the money was spent and
 * recorded when they were posted).
 */
export async function sweepSerpPreviews(
  now: Date = new Date(),
  onFailure?: (providerTaskId: string, error: unknown) => Promise<void>,
): Promise<PreviewSweepResult> {
  let stale = 0;
  let failures = 0;
  const staleReads = await serpPreviewRepo.listStalePostedReads(
    new Date(now.getTime() - SERP_PREVIEW_STALE_MS),
    new Date(now.getTime() - SERP_PREVIEW_GIVE_UP_MS),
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

  const giveUpBefore = new Date(now.getTime() - SERP_PREVIEW_GIVE_UP_MS);
  const abandonedReads =
    await serpPreviewRepo.abandonPostedBefore(giveUpBefore);
  // A pending preview with no read left to wait for (a recording that failed
  // after the post) closes as well.
  const orphaned =
    await serpPreviewRepo.listPendingWithoutPostedReads(giveUpBefore);
  const toClose = [...new Set([...abandonedReads.previewIds, ...orphaned])];
  let closed = 0;
  for (const previewId of toClose) {
    const before = await serpPreviewRepo.findById(previewId);
    const after = await closeSerpPreviewIfComplete(previewId, now);
    if (before?.state === "pending" && after && after.state !== "pending") {
      closed += 1;
      await afterReadStored(previewId);
    }
  }
  return { stale, abandoned: abandonedReads.reads, closed, failures };
}

/** Which of these provider task ids are posted reads of this instance. */
export async function listPostedPreviewTaskIds(
  providerTaskIds: readonly string[],
): Promise<Set<string>> {
  return serpPreviewRepo.listPostedProviderTaskIds(providerTaskIds);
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
