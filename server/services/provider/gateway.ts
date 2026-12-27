import { setTimeout as sleep } from "node:timers/promises";

import { componentLogger } from "#server/infra/logger";
import {
  DATAFORSEO_LIVE_TIMEOUT_MS,
  DATAFORSEO_TASK_POST_TIMEOUT_MS,
  DataForSeoTransportError,
  dataForSeoRequest,
} from "#server/infra/provider/dataforseo-http";
import * as providerCacheRepo from "#server/repositories/provider-cache.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  ZERO_COST_ESTIMATE,
  roundLedgerUsd,
  type CostEstimate,
} from "~~/shared/utils/cost-estimate";
import { PROVIDER_FEATURES } from "~~/shared/utils/provider-features";

import { assertProviderConfigured } from "./configured";
import { buildCacheKey } from "./cache-key";
import {
  CACHE_MAX_PAYLOAD_BYTES,
  isLockHeldAfterPossibleBill,
  lockTtlSecondsFor,
  readCachedAnswer,
  readStoredAnswer,
  rememberCachedAnswer,
  tryAcquireRequestLock,
  type CachedAnswer,
  type RequestLock,
} from "./cache";
import {
  CostAboveMaxError,
  ProviderError,
  classifyDataForSeoStatus,
  isTransientDataForSeoStatus,
} from "./errors";
import { toJsonbSafe } from "./jsonb-safe";
import { writeLedgerEntry, type LedgerCharge } from "./ledger";
// Registers the Postgres spend guard as the default guard of the port.
import "#server/services/spend/guard";
import {
  recordUnconfirmedSpend,
  writeTaskResiliently,
  type RecordedTask,
} from "./task-recording";
import type { Capability } from "~~/shared/utils/project-capabilities";
import { getSpendGuard, type SpendContext } from "./spend-guard";
import { toProviderError } from "./transport-errors";

import type {
  ProviderCachedResult,
  ProviderCall,
  ProviderCallContext,
  ProviderCallEstimate,
  ProviderCallOptions,
  ProviderCallResult,
  ProviderEstimateOptions,
  ProviderPeekOptions,
  ProviderStoredResult,
} from "./types";

const log = componentLogger("providerGateway");

/** How often a request that waits for an identical one looks at the cache. */
const WAIT_POLL_MS = 150;

/**
 * The longest one call can take: every attempt at its full transport timeout.
 * The request lock lives this long plus a margin, and a waiter gives up after it.
 */
function callBudgetMs<P, N, D>(call: ProviderCall<P, N, D>): number {
  const timeoutMs =
    call.timeoutMs ??
    (call.endpoint.endsWith("/task_post")
      ? DATAFORSEO_TASK_POST_TIMEOUT_MS
      : DATAFORSEO_LIVE_TIMEOUT_MS);
  return timeoutMs * (call.repeatable ? 2 : 1);
}

type CallScope = {
  projectId: number | null;
  /** The project's owner as the call started. */
  ownerId: string | null;
  userId: string | null;
  actorReason: string | null;
};

/**
 * The ownership step of every call. A user actor needs a project and gets it
 * through `requireProjectAccess` (404 when it is not theirs); a system actor may
 * name a project or run account-level with `null`.
 */
async function resolveCallScope(
  ctx: ProviderCallContext,
  capability: Capability,
): Promise<CallScope> {
  if (isSystemContext(ctx.actor)) {
    const project =
      ctx.projectCuid === null
        ? null
        : await requireProjectAccess(ctx.actor, ctx.projectCuid, capability);
    return {
      projectId: project?.id ?? null,
      ownerId: project?.userId ?? null,
      userId: null,
      actorReason: ctx.actor.reason,
    };
  }
  if (ctx.projectCuid === null) {
    throw new ServiceError(400, "A project is required for this request");
  }
  const project = await requireProjectAccess(
    ctx.actor,
    ctx.projectCuid,
    capability,
  );
  return {
    projectId: project.id,
    ownerId: project.userId,
    userId: ctx.actor,
    actorReason: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The task objects of a DataForSEO answer. */
function tasksOf(payload: unknown): Record<string, unknown>[] {
  if (!isRecord(payload) || !Array.isArray(payload.tasks)) return [];
  return payload.tasks.filter(isRecord);
}

/**
 * What the provider reported as the cost of this answer: the response total
 * when present, else the sum of the tasks' costs. Null when the answer carries
 * no cost at all.
 */
export function extractAnswerCostUsd(payload: unknown): number | null {
  if (isRecord(payload)) {
    const total = numberOrNull(payload.cost);
    if (total !== null) return total;
  }
  let sum = 0;
  let seen = false;
  for (const task of tasksOf(payload)) {
    const cost = numberOrNull(task.cost);
    if (cost !== null) {
      sum += cost;
      seen = true;
    }
  }
  return seen ? sum : null;
}

function firstTaskId(payload: unknown): string | null {
  const id = tasksOf(payload)[0]?.id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/**
 * Whether the provider's own status says the request worked. The provider
 * reports errors inside HTTP 200 answers; every task must carry an accepted
 * code.
 */
function readAnswerStatus(
  payload: unknown,
  accepted: readonly number[],
): { ok: boolean; statusCode: number | null; statusMessage: string } {
  const tasks = tasksOf(payload);
  const rows = tasks.length > 0 ? tasks : isRecord(payload) ? [payload] : [];
  if (rows.length === 0) {
    return { ok: false, statusCode: null, statusMessage: "no answer" };
  }
  for (const row of rows) {
    const statusCode = numberOrNull(row.status_code);
    if (statusCode === null || !accepted.includes(statusCode)) {
      return {
        ok: false,
        statusCode,
        statusMessage:
          typeof row.status_message === "string" ? row.status_message : "",
      };
    }
  }
  return {
    ok: true,
    statusCode: numberOrNull(rows[0]?.status_code),
    statusMessage: "",
  };
}

/** After the settling transaction has committed; the guard must not break the call. */
async function runAfterCommit(
  guard: ReturnType<typeof getSpendGuard>,
  reservation: Awaited<ReturnType<ReturnType<typeof getSpendGuard>["reserve"]>>,
): Promise<void> {
  try {
    await guard.afterCommit?.(reservation);
  } catch (error) {
    log.warn({ err: error }, "spend guard afterCommit failed");
  }
}

/** A failed answer that the provider may still have billed. */
class BilledFailure extends Error {
  constructor(
    readonly providerError: ProviderError,
    readonly costUsd: number,
    readonly externalTaskId: string | null,
  ) {
    super(providerError.message);
  }
}

type SentAnswer = {
  payload: unknown;
  costUsd: number;
  externalTaskId: string | null;
};

/**
 * Sends the request. At most one retry, and only when `repeatable` and the
 * failure cannot have been billed: a connection error before the request was
 * sent (refused, DNS, connect timeout), or a transient provider error whose
 * answer cost 0. A timeout or a connection that broke after sending is never
 * retried.
 */
async function send<P, N, D>(
  call: ProviderCall<P, N, D>,
  normalized: N,
): Promise<SentAnswer> {
  const body = call.buildBody?.(normalized);
  const attempts = call.repeatable ? 2 : 1;
  for (let attempt = 1; ; attempt += 1) {
    let raw: unknown;
    try {
      raw = await dataForSeoRequest(call.method, call.endpoint, body, {
        timeoutMs: call.timeoutMs,
      });
    } catch (error) {
      if (
        error instanceof DataForSeoTransportError &&
        error.kind === "connection" &&
        attempt < attempts
      ) {
        log.warn({ endpoint: call.endpoint }, "connection failed; retrying");
        continue;
      }
      throw toProviderError(error);
    }

    const cost = extractAnswerCostUsd(raw);
    const status = readAnswerStatus(raw, call.acceptStatusCodes);
    if (status.ok) {
      if (cost === null) {
        // Never bill-blind: the ledger records 0, and this says so.
        log.warn(
          { endpoint: call.endpoint },
          "provider answer carries no cost; recording 0",
        );
      }
      return {
        payload: raw,
        costUsd: cost ?? 0,
        externalTaskId: firstTaskId(raw),
      };
    }
    if (
      attempt < attempts &&
      (cost ?? 0) === 0 &&
      isTransientDataForSeoStatus(status.statusCode)
    ) {
      log.warn(
        { endpoint: call.endpoint, statusCode: status.statusCode },
        "transient provider error with cost 0; retrying",
      );
      continue;
    }
    throw new BilledFailure(
      new ProviderError(
        classifyDataForSeoStatus(status.statusCode),
        `DataForSEO ${call.endpoint} answered ${status.statusCode ?? "?"}: ${status.statusMessage}`,
        status.statusCode,
        (cost ?? 0) > 0,
      ),
      cost ?? 0,
      firstTaskId(raw),
    );
  }
}

function spendContext(
  scope: CallScope,
  ctx: ProviderCallContext,
): SpendContext {
  return {
    projectId: scope.projectId,
    ownerId: scope.ownerId,
    userId: scope.userId,
    actorReason: scope.actorReason,
    feature: ctx.feature,
  };
}

function chargesFor(scope: CallScope, chargedUsd: number): LedgerCharge[] {
  return scope.projectId === null
    ? []
    : [{ projectId: scope.projectId, ownerId: scope.ownerId, chargedUsd }];
}

/** A cached answer: no request, cost 0, but a ledger entry so savings show. */
async function serveCached<P, N, D>(
  ctx: ProviderCallContext,
  scope: CallScope,
  call: ProviderCall<P, N, D>,
  answer: CachedAnswer,
  cacheKey: string,
): Promise<ProviderCallResult<D>> {
  const written = await inTransaction(() =>
    writeLedgerEntry({
      provider: call.provider,
      feature: ctx.feature,
      endpoint: call.endpoint,
      units: 1,
      costUsd: 0,
      cached: true,
      externalTaskId: null,
      userId: scope.userId,
      actorReason: scope.actorReason,
      charges: chargesFor(scope, 0),
    }),
  );
  return {
    data: call.parse(answer.payload),
    costUsd: 0,
    cached: true,
    fetchedAt: answer.fetchedAt,
    ledgerEntryId: written.recorded ? written.entryId : 0,
    answerKey: cacheKey,
  };
}

type LockOutcome =
  | { kind: "cached"; answer: CachedAnswer }
  | { kind: "lock"; lock: RequestLock };

/**
 * One call for parallel duplicates. The first request takes the lock and
 * calls; the others wait up to the call timeout and then read the cache. When
 * the holder fails without a possible bill and releases the lock, a waiter
 * takes it and calls itself. When the holder times out (and keeps the lock),
 * the waiters answer with the timeout instead of calling again.
 */
async function acquireOrWaitForCache<P, N, D>(
  scope: CallScope,
  call: ProviderCall<P, N, D>,
  cacheKey: string,
  newerThan: Date | undefined,
): Promise<LockOutcome> {
  const cacheScope = { projectId: scope.projectId };
  const budgetMs = callBudgetMs(call);
  const lockSeconds = lockTtlSecondsFor(budgetMs);
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const lock = await tryAcquireRequestLock(cacheScope, cacheKey, lockSeconds);
    if (lock) {
      // The holder before us may have stored its answer just now.
      const answer = await readCachedAnswer(
        cacheScope,
        cacheKey,
        new Date(),
        newerThan,
      );
      if (answer) {
        await lock.release();
        return { kind: "cached", answer };
      }
      return { kind: "lock", lock };
    }
    const answer = await readCachedAnswer(
      cacheScope,
      cacheKey,
      new Date(),
      newerThan,
    );
    if (answer) return { kind: "cached", answer };
    if (
      Date.now() >= deadline ||
      (await isLockHeldAfterPossibleBill(cacheScope, cacheKey))
    ) {
      // The holder is silent after a full call timeout, so it has timed out
      // itself, and its request may have been billed. Calling again would pay
      // for the same question once more per waiter: answer with the timeout.
      throw new ProviderError(
        "provider_timeout",
        "An identical request is still waiting for the provider",
        null,
        false,
      );
    }
    await sleep(WAIT_POLL_MS);
  }
}

/**
 * Books a request that may have been billed although no answer arrived, and
 * settles its reservation with it (see `recordUnconfirmedSpend`). When the
 * entry cannot be written, the reservation is kept (it expires on its own),
 * never released: releasing it would make possibly spent money free.
 */
async function bookUnconfirmedSpend<P, N, D>(
  guard: ReturnType<typeof getSpendGuard>,
  reservation: Awaited<ReturnType<ReturnType<typeof getSpendGuard>["reserve"]>>,
  ctx: ProviderCallContext,
  scope: CallScope,
  call: ProviderCall<P, N, D>,
  estimate: CostEstimate,
): Promise<void> {
  const costUsd = roundLedgerUsd(estimate.expectedUsd);
  const { complete } = await recordUnconfirmedSpend(
    {
      provider: call.provider,
      feature: ctx.feature,
      endpoint: call.endpoint,
      units: estimate.units,
      estimatedUsd: costUsd,
      userId: scope.userId,
      actorReason: scope.actorReason,
      charges: chargesFor(scope, costUsd),
    },
    (recorded) =>
      guard.settle(
        reservation,
        { chargedUsd: recorded.chargedUsd, actualUsd: recorded.actualUsd },
        recorded.entryId,
      ),
  );
  if (!complete) {
    log.error(
      { endpoint: call.endpoint, feature: ctx.feature, costUsd },
      "possibly billed provider call could not be recorded; reservation kept",
    );
  }
}

async function requestAndRecord<P, N, D>(
  ctx: ProviderCallContext,
  scope: CallScope,
  call: ProviderCall<P, N, D>,
  normalized: N,
  estimate: CostEstimate,
  options: ProviderCallOptions,
  cache: { key: string; ttlSeconds: number },
): Promise<ProviderCallResult<D>> {
  const guard = getSpendGuard();
  const reservation = await guard.reserve(spendContext(scope, ctx), estimate, {
    maxCostUsd: options.maxCostUsd,
    class: PROVIDER_FEATURES[ctx.feature].scheduled ? "scheduled" : "adhoc",
  });

  let sent: SentAnswer;
  try {
    options.onSend?.();
    sent = await send(call, normalized);
  } catch (error) {
    if (error instanceof BilledFailure && error.costUsd > 0) {
      // The provider billed a request that failed. The money is spent, so it
      // is recorded and charged; nothing is cached.
      const recorded = await writeTaskResiliently(
        {
          provider: call.provider,
          feature: ctx.feature,
          endpoint: call.endpoint,
          units: estimate.units,
          costUsd: error.costUsd,
          externalTaskId: error.externalTaskId,
          userId: scope.userId,
          actorReason: scope.actorReason,
          charges: chargesFor(scope, error.costUsd),
        },
        (done) =>
          guard.settle(
            reservation,
            { chargedUsd: done.chargedUsd, actualUsd: done.actualUsd },
            done.entryId,
          ),
      );
      // `duplicate`: the task was booked before, so nothing is held for it.
      // `failed`: the spend could not be written; the reservation stays until
      // it expires instead of turning spent money into free money.
      if (recorded.status === "duplicate") await guard.release(reservation);
      if (recorded.status === "failed") {
        log.error(
          { endpoint: call.endpoint, feature: ctx.feature },
          "billed failed provider call could not be recorded; reservation kept",
        );
      }
      await runAfterCommit(guard, reservation);
      error.providerError.billedUsd = roundLedgerUsd(error.costUsd);
      throw error.providerError;
    }
    if (error instanceof ProviderError && error.possiblyBilled) {
      // A timeout, or a connection that broke after sending: the provider may
      // have billed it. The money stays counted, as an entry at the estimate,
      // so the limits and the admin view see it. Nothing is cached.
      await bookUnconfirmedSpend(
        guard,
        reservation,
        ctx,
        scope,
        call,
        estimate,
      );
      // Also when the ledger write failed: the request may still have been
      // billed, so a caller's running ceiling has to count it.
      error.billedUsd = roundLedgerUsd(estimate.expectedUsd);
      throw error;
    }
    await guard.release(reservation);
    throw error instanceof BilledFailure ? error.providerError : error;
  }

  let payload = sent.payload;
  if (call.refine) {
    try {
      payload = await call.refine(payload);
    } catch (error) {
      log.warn(
        { err: error, endpoint: call.endpoint },
        "follow-up step failed; keeping the original answer",
      );
    }
  }

  let data: D | undefined;
  let parseError: unknown = null;
  try {
    data = call.parse(payload);
  } catch (error) {
    parseError = error;
  }

  const now = new Date();
  const ttl = cache.ttlSeconds;
  const cacheable =
    parseError === null &&
    ttl > 0 &&
    Buffer.byteLength(JSON.stringify(payload)) <= CACHE_MAX_PAYLOAD_BYTES;
  if (parseError === null && ttl > 0 && !cacheable) {
    log.info(
      { endpoint: call.endpoint, feature: ctx.feature },
      "answer above the cache size limit; returned but not stored",
    );
  }

  const costUsd = roundLedgerUsd(sent.costUsd);
  // One task, written on its own and never lost: a project that was deleted
  // while the call was in flight must not roll the ledger back (the money is
  // spent either way). A repeated live task id is recorded without the key.
  const entryBase = {
    provider: call.provider,
    feature: ctx.feature,
    endpoint: call.endpoint,
    units: estimate.units,
    costUsd,
    userId: scope.userId,
    actorReason: scope.actorReason,
    charges: chargesFor(scope, costUsd),
  };
  const settleWith = (done: RecordedTask) =>
    guard.settle(
      reservation,
      { chargedUsd: done.chargedUsd, actualUsd: done.actualUsd },
      done.entryId,
    );
  let recorded = await writeTaskResiliently(
    { ...entryBase, externalTaskId: sent.externalTaskId },
    settleWith,
  );
  if (recorded.status === "duplicate") {
    recorded = await writeTaskResiliently(
      { ...entryBase, externalTaskId: null },
      settleWith,
    );
  }
  let entryId = 0;
  if (recorded.status === "recorded") {
    entryId = recorded.entryId;
  } else {
    // The answer is paid for and in the caller's hands, but the books do not
    // have it: say so loudly. The reservation expires by itself.
    log.error(
      { endpoint: call.endpoint, feature: ctx.feature, costUsd },
      "paid provider call could not be recorded; reservation kept",
    );
  }

  await runAfterCommit(guard, reservation);

  // The cache row comes after the ledger transaction on purpose: the money is
  // spent either way, so a cache row Postgres refuses must never undo the
  // ledger entry, the charge or the settlement. The caller still gets the answer.
  let cachedInPostgres = false;
  const storedPayload = cacheable ? toJsonbSafe(payload) : null;
  if (cacheable && parseError === null) {
    try {
      await providerCacheRepo.upsert({
        projectId: scope.projectId,
        cacheKey: cache.key,
        provider: call.provider,
        endpoint: call.endpoint,
        feature: ctx.feature,
        params: toJsonbSafe(normalized as unknown),
        payload: storedPayload,
        costUsd,
        ledgerEntryId: entryId > 0 ? entryId : null,
        fetchedAt: now,
        expiresAt: new Date(now.getTime() + ttl * 1000),
      });
      cachedInPostgres = true;
    } catch (error) {
      log.error(
        { err: error, endpoint: call.endpoint, feature: ctx.feature },
        "provider answer could not be cached; the ledger entry is kept",
      );
    }
  }

  if (parseError !== null) {
    log.error(
      { err: parseError, endpoint: call.endpoint },
      "could not read a billed provider answer",
    );
    const unreadable = new ProviderError(
      "provider_failed",
      "The provider answer could not be read",
      null,
      true,
      roundLedgerUsd(costUsd),
    );
    // The answer was billed and recorded: the caller's running cost needs it.
    unreadable.billedUsd = costUsd;
    throw unreadable;
  }

  if (cachedInPostgres) {
    await rememberCachedAnswer(
      { projectId: scope.projectId },
      cache.key,
      {
        payload: storedPayload,
        costUsd,
        fetchedAt: now,
        expiresAt: new Date(now.getTime() + ttl * 1000),
        ledgerEntryId: entryId > 0 ? entryId : null,
      },
      now,
    );
  }

  return {
    data: data as D,
    costUsd,
    cached: false,
    fetchedAt: now,
    ledgerEntryId: entryId,
    answerKey: cachedInPostgres ? cache.key : null,
  };
}

/**
 * The one way to send a paid request (ADR-010).
 *
 * Order: configured check, ownership, cache lookup, the caller's `maxCostUsd`,
 * spend guard reserve, request, parse, then one database transaction that
 * writes the ledger entry, the charge, both daily rollups, the cache row and
 * settles the reservation. A failed request releases the reservation.
 */
export async function callProvider<P, N, D>(
  ctx: ProviderCallContext,
  call: ProviderCall<P, N, D>,
  params: P,
  options: ProviderCallOptions = {},
): Promise<ProviderCallResult<D>> {
  assertProviderConfigured();
  const scope = await resolveCallScope(ctx, "project.spend");
  const normalized = call.normalize(params);
  const cacheKey = buildCacheKey(call.provider, call.endpoint, normalized);
  const ttlSeconds = PROVIDER_FEATURES[ctx.feature].ttlSeconds;
  const refresh = options.cache === "refresh";
  const startedAt = new Date();
  const cacheScope = { projectId: scope.projectId };

  if (ttlSeconds > 0 && !refresh) {
    const hit = await readCachedAnswer(cacheScope, cacheKey, startedAt);
    if (hit) return serveCached(ctx, scope, call, hit, cacheKey);
  }

  const estimate = call.estimate(normalized);
  if (
    options.maxCostUsd !== undefined &&
    estimate.maxUsd > options.maxCostUsd + 1e-9
  ) {
    throw new CostAboveMaxError(estimate.maxUsd, options.maxCostUsd);
  }

  if (ttlSeconds === 0) {
    return requestAndRecord(ctx, scope, call, normalized, estimate, options, {
      key: cacheKey,
      ttlSeconds,
    });
  }

  const outcome = await acquireOrWaitForCache(
    scope,
    call,
    cacheKey,
    refresh ? startedAt : undefined,
  );
  if (outcome.kind === "cached") {
    return serveCached(ctx, scope, call, outcome.answer, cacheKey);
  }
  // A request that may have been billed keeps the lock until it expires, so
  // an identical request cannot pay for the same question again right away.
  let keepLock = false;
  try {
    return await requestAndRecord(
      ctx,
      scope,
      call,
      normalized,
      estimate,
      options,
      { key: cacheKey, ttlSeconds },
    );
  } catch (error) {
    keepLock = error instanceof ProviderError && error.possiblyBilled;
    throw error;
  } finally {
    if (keepLock) await outcome.lock.keepAfterPossibleBill();
    else await outcome.lock.release();
  }
}

/**
 * What a call would cost now. A request the cache would answer estimates 0,
 * unless `options.cache === "refresh"` asks for the uncached price (e.g. when
 * quoting a recurring scheduled run).
 * Resolves ownership like the call itself, so a project that is not the
 * caller's is a 404 here too. Does not require credentials: the price is
 * shown whether or not the provider is configured.
 */
export async function estimateProviderCall<P, N, D>(
  ctx: ProviderCallContext,
  call: ProviderCall<P, N, D>,
  params: P,
  options: ProviderEstimateOptions = {},
): Promise<ProviderCallEstimate> {
  const scope = await resolveCallScope(ctx, "project.spend");
  const normalized = call.normalize(params);
  const estimate = call.estimate(normalized);
  const ttlSeconds = PROVIDER_FEATURES[ctx.feature].ttlSeconds;
  if (ttlSeconds > 0 && options.cache !== "refresh") {
    const hit = await readCachedAnswer(
      { projectId: scope.projectId },
      buildCacheKey(call.provider, call.endpoint, normalized),
      new Date(),
    );
    if (hit) {
      return {
        ...ZERO_COST_ESTIMATE,
        units: estimate.units,
        assumptions: [{ key: "cached" }],
        pricesAsOf: estimate.pricesAsOf,
        cached: true,
      };
    }
  }
  return { ...estimate, cached: false };
}

/**
 * The answer the cache holds right now, or null. Reads only: no request, no
 * ledger entry, no reservation, and no credentials needed. Resolves ownership
 * like the call itself. For planners that need to know what a repeat would cost.
 *
 * With `allowExpired` it also finds an answer past its lifetime and says so in
 * `stale`: for pages that show a paid result again ("a read never pays").
 */
export function peekProviderCall<P, N, D>(
  ctx: ProviderCallContext,
  call: ProviderCall<P, N, D>,
  params: P,
): Promise<ProviderCachedResult<D> | null>;
export function peekProviderCall<P, N, D>(
  ctx: ProviderCallContext,
  call: ProviderCall<P, N, D>,
  params: P,
  options: ProviderPeekOptions,
): Promise<ProviderStoredResult<D> | null>;
export async function peekProviderCall<P, N, D>(
  ctx: ProviderCallContext,
  call: ProviderCall<P, N, D>,
  params: P,
  options?: ProviderPeekOptions,
): Promise<ProviderCachedResult<D> | ProviderStoredResult<D> | null> {
  const scope = await resolveCallScope(ctx, "project.read");
  if (PROVIDER_FEATURES[ctx.feature].ttlSeconds <= 0) return null;
  const normalized = call.normalize(params);
  const cacheKey = buildCacheKey(call.provider, call.endpoint, normalized);
  const cacheScope = { projectId: scope.projectId };
  const read = (hit: CachedAnswer) => ({
    data: call.parse(hit.payload),
    costUsd: hit.costUsd,
    fetchedAt: hit.fetchedAt,
    expiresAt: hit.expiresAt,
    answerKey: cacheKey,
  });

  if (options?.allowExpired) {
    const stored = await readStoredAnswer(cacheScope, cacheKey, new Date());
    return stored ? { ...read(stored), stale: stored.stale } : null;
  }
  const hit = await readCachedAnswer(cacheScope, cacheKey, new Date());
  return hit ? read(hit) : null;
}

/**
 * True while an identical request may still be billed: an earlier one timed
 * out or failed after the provider may have charged for it, and the gateway
 * keeps the request marked for a few minutes instead of paying twice. A call
 * made now would be refused (`provider_timeout`), so a planner that knows this
 * can say so instead of offering a retry that buys nothing. Reads only.
 */
export async function isProviderCallBlocked<P, N, D>(
  ctx: ProviderCallContext,
  call: ProviderCall<P, N, D>,
  params: P,
): Promise<boolean> {
  const scope = await resolveCallScope(ctx, "project.read");
  if (PROVIDER_FEATURES[ctx.feature].ttlSeconds <= 0) return false;
  const normalized = call.normalize(params);
  return isLockHeldAfterPossibleBill(
    { projectId: scope.projectId },
    buildCacheKey(call.provider, call.endpoint, normalized),
  );
}
