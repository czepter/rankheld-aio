import * as serpMeasurementChainRepo from "#server/repositories/serp-measurement-chain.repo";
import * as serpMeasurementQueryRepo from "#server/repositories/serp-measurement-query.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { componentLogger } from "#server/infra/logger";
import {
  DEFAULT_SERP_DEPTH,
  projectDomain,
} from "#server/services/serp/constants";
import {
  announceMeasurementToProjects,
  announceSerpFetch,
  buildMeasurementRow,
} from "#server/services/serp/measurement";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import {
  buildChainQueryTag,
  decideChainStep,
  type ChainDecision,
  type ChainPositions,
  type ChainQueryStatus,
} from "~~/shared/utils/serp-measure-chain";
import {
  BE_SURE_DEADLINE_MS,
  BE_SURE_GAP_MS,
} from "~~/shared/utils/serp-measure-mode";
import {
  classifyMeasurement,
  normalizeProviderError,
} from "~~/shared/utils/serp-measurement";

import type { SerpKeywordRow } from "#server/repositories/serp-keyword.repo";
import type { SerpMeasurementChainRow } from "#server/repositories/serp-measurement-chain.repo";
import type { SerpMeasurementQueryRow } from "#server/repositories/serp-measurement-query.repo";
import type { NewSerpMeasurementRow } from "#server/repositories/serp-measurement.repo";
import type { UpsertRankingInput } from "#server/repositories/serp-ranking.repo";
import type { DataForSeoSerpProvider } from "#server/workers/lib/serp/dataforseo";
import type { SerpResultItem } from "~~/shared/types/serp-rankings";

/**
 * The "be sure" measurement chain: up to three queries of one unit and day, of
 * which exactly one becomes the measurement of the day when the chain ends.
 *
 * Until then nothing is written to serp_rankings or serp_measurements, so
 * charts and alerts keep seeing the last finished result. The state lives in
 * Postgres, not in delayed jobs, so a worker restart simply resumes at the next
 * tick. Every transition runs under the row lock of the chain.
 */

const log = componentLogger("serpMeasureChain");

const BATCH_SIZE = 100;

const utcDay = (at: Date) => at.toISOString().slice(0, 10);

type Provider = Pick<DataForSeoSerpProvider, "enqueue">;

export type ChainContext = { domains: string[]; stillBeSure: boolean };

/** Live state of the trackings of a unit, read once before a transition. */
export async function loadChainContext(
  serpKeywordId: number,
): Promise<ChainContext> {
  const [trackings, beSure] = await Promise.all([
    trackedKeywordRepo.listWithProjectBySerpKeywordId(serpKeywordId),
    trackedKeywordRepo.listBeSureSerpKeywordIds([serpKeywordId]),
  ]);
  return {
    domains: [
      ...new Set(
        trackings
          .filter((tracking) => tracking.active)
          .map((tracking) => projectDomain(tracking.projectName)),
      ),
    ],
    stillBeSure: beSure.length > 0,
  };
}

/**
 * Decides per due unit: a chain, the single-query path, or nothing because a
 * chain already exists for today.
 */
export async function splitByMeasureMode(
  rows: SerpKeywordRow[],
  now: Date,
): Promise<{
  chainRows: SerpKeywordRow[];
  singleRows: SerpKeywordRow[];
  skippedChain: number;
}> {
  const ids = rows.map((row) => row.id);
  const date = utcDay(now);
  const [beSure, chains, measured] = await Promise.all([
    trackedKeywordRepo.listBeSureSerpKeywordIds(ids),
    serpMeasurementChainRepo.listUnitIdsWithChainOn(ids, date),
    serpMeasurementRepo.listUnitIdsWithRowOn(ids, date),
  ]);
  const beSureIds = new Set(beSure.map((row) => row.serpKeywordId));
  const chainIds = new Set(chains.map((row) => row.serpKeywordId));
  const measuredIds = new Set(measured.map((row) => row.serpKeywordId));

  const chainRows: SerpKeywordRow[] = [];
  const singleRows: SerpKeywordRow[] = [];
  let skippedChain = 0;
  for (const row of rows) {
    if (chainIds.has(row.id)) {
      skippedChain += 1;
    } else if (beSureIds.has(row.id) && !measuredIds.has(row.id)) {
      chainRows.push(row);
    } else {
      // Includes "be sure" units already measured today: a retry or a tracking
      // added during the day stays with today's existing measurement.
      singleRows.push(row);
    }
  }
  return { chainRows, singleRows, skippedChain };
}

export type OutgoingChainQuery = {
  chainId: number;
  queryId: number;
  seq: number;
  unit: SerpKeywordRow;
};

/**
 * Sends queries in batches. Stores the task id and writes the serp_task_log row
 * (the in-flight lock and the reconcile sweeps work off it). A batch that fails
 * over HTTP uses up the slot of its queries instead of being retried, because
 * the provider may already have billed it.
 */
export async function sendChainQueries(
  queries: readonly OutgoingChainQuery[],
  provider: Provider,
  runCuid: string,
): Promise<{
  accepted: OutgoingChainQuery[];
  noTaskId: OutgoingChainQuery[];
}> {
  const accepted: OutgoingChainQuery[] = [];
  const noTaskId: OutgoingChainQuery[] = [];

  for (let i = 0; i < queries.length; i += BATCH_SIZE) {
    const batch = queries.slice(i, i + BATCH_SIZE);
    let results: { providerTaskId: string | null }[];
    try {
      results = await provider.enqueue(
        batch.map(({ unit, queryId }) => ({
          keyword: unit.normalizedKeyword,
          locationCode: unit.locationCode,
          languageCode: unit.languageCode,
          device: unit.device === "mobile" ? "mobile" : "desktop",
          depth: DEFAULT_SERP_DEPTH,
          tag: buildChainQueryTag(runCuid, unit.id, queryId),
        })),
      );
    } catch (error) {
      log.error(
        { err: error, queries: batch.length },
        "sending a batch of chain queries failed; their slots are used up",
      );
      for (const query of batch) {
        await serpMeasurementQueryRepo.markSendFailed(
          query.queryId,
          "provider_error",
        );
      }
      continue;
    }

    const logRows: { serpKeywordId: number; providerTaskId: string }[] = [];
    for (const [index, query] of batch.entries()) {
      const providerTaskId = results[index]?.providerTaskId ?? null;
      if (providerTaskId === null) {
        await serpMeasurementQueryRepo.markSendFailed(
          query.queryId,
          "provider_error",
        );
        noTaskId.push(query);
        continue;
      }
      await serpMeasurementQueryRepo.setProviderTaskId(
        query.queryId,
        providerTaskId,
      );
      logRows.push({ serpKeywordId: query.unit.id, providerTaskId });
      accepted.push(query);
    }
    await serpTaskLogRepo.insertLogRowsIgnoringDuplicates(logRows);
  }

  return { accepted, noTaskId };
}

/**
 * Opens today's chain for each unit and sends its first query. A unit that lost
 * the claim to a concurrent run is counted, not sent. When the provider takes a
 * first query without giving a task id the chain ends `not_started` and the
 * unit stays un-stamped, as in the single-query path.
 */
export async function startChains(
  rows: SerpKeywordRow[],
  options: { runCuid: string; provider: Provider; now: Date },
): Promise<{
  enqueued: number;
  lostClaims: number;
  acceptedIds: number[];
  droppedIds: number[];
}> {
  const { runCuid, provider, now } = options;
  const outgoing: OutgoingChainQuery[] = [];
  let lostClaims = 0;

  for (const unit of rows) {
    const claim = await serpMeasurementChainRepo.claimChain({
      serpKeywordId: unit.id,
      date: utcDay(now),
      startedAt: now,
      deadlineAt: new Date(now.getTime() + BE_SURE_DEADLINE_MS),
      nextCheckAt: new Date(now.getTime() + BE_SURE_GAP_MS),
      depthRequested: DEFAULT_SERP_DEPTH,
    });
    if (claim === null) {
      lostClaims += 1;
    } else {
      outgoing.push({ ...claim, seq: 1, unit });
    }
  }

  const { accepted, noTaskId } = await sendChainQueries(
    outgoing,
    provider,
    runCuid,
  );

  for (const query of noTaskId) {
    await serpMeasurementChainRepo.withLockedChain(
      query.chainId,
      async ({ chain, tx }) => {
        if (chain.state !== "collecting") return;
        await serpMeasurementRepo.recordChainResult(
          {
            chainId: chain.id,
            ranking: null,
            measurement: null,
            measuredAt: new Date(),
            providerTaskIds: [],
            outcome: "not_started",
            stopReason: null,
            finalSeq: null,
          },
          tx,
        );
      },
    );
  }

  return {
    enqueued: accepted.length,
    lostClaims,
    acceptedIds: accepted.map((query) => query.unit.id),
    droppedIds: noTaskId.map((query) => query.unit.id),
  };
}

type StoredPayload = {
  ranking: UpsertRankingInput | null;
  measurement: NewSerpMeasurementRow;
};

function asStoredPayload(value: unknown): StoredPayload | null {
  if (value === null || typeof value !== "object") return null;
  const payload = value as Partial<StoredPayload>;
  return payload.measurement ? (value as StoredPayload) : null;
}

/** Writes the measurement of the day from the chosen query, inside the lock. */
async function writeChainResult(
  chain: SerpMeasurementChainRow,
  queries: readonly SerpMeasurementQueryRow[],
  decision: Extract<ChainDecision, { kind: "finalize" }>,
  executor: Parameters<typeof serpMeasurementRepo.recordChainResult>[1],
  now: Date,
): Promise<NewSerpMeasurementRow> {
  const chosen = queries.find((query) => query.seq === decision.finalSeq);
  const payload = asStoredPayload(chosen?.payload);
  const unusable = queries.filter(
    (query) => query.status !== "ok" && query.status !== "pending",
  ).length;

  const measurement: NewSerpMeasurementRow = payload
    ? {
        ...payload.measurement,
        date: chain.date,
        startedAt: chain.startedAt,
        finishedAt: now,
        retryCount: unusable,
      }
    : buildMeasurementRow(
        {
          ...classifyMeasurement({
            depthRequested: DEFAULT_SERP_DEPTH,
            failedPages: [],
            empty: true,
          }),
          status: "failed",
        },
        {
          serpKeywordId: chain.serpKeywordId,
          date: chain.date,
          providerTaskId: null,
          startedAt: chain.startedAt,
          finishedAt: now,
          retryCount: unusable,
        },
        {
          errorCode: lastErrorCode(queries),
          errorMessage: "No query of the chain delivered a usable result",
        },
      );

  await serpMeasurementRepo.recordChainResult(
    {
      chainId: chain.id,
      ranking: payload?.ranking
        ? { ...payload.ranking, date: chain.date }
        : null,
      measurement,
      measuredAt: now,
      providerTaskIds: queries.flatMap((query) => query.providerTaskId ?? []),
      outcome: payload ? decision.outcome : "no_result",
      stopReason: decision.stopReason,
      finalSeq: payload ? decision.finalSeq : null,
    },
    executor,
  );
  return measurement;
}

function lastErrorCode(
  queries: readonly SerpMeasurementQueryRow[],
): "timeout" | "provider_error" | "unknown" {
  const code = queries.findLast((query) => query.errorCode)?.errorCode;
  return code === "provider_error" || code === "timeout" ? code : "unknown";
}

export type ChainStepResult = {
  finalized: NewSerpMeasurementRow | null;
  dispatch: OutgoingChainQueryDraft | null;
};

type OutgoingChainQueryDraft = {
  chainId: number;
  queryId: number;
  seq: number;
};

/**
 * Applies the decision for a chain inside its lock. Only the tick sends and
 * moves the next check: a result that arrives can end the chain but otherwise
 * leaves the schedule alone.
 */
export async function applyChainStep(
  chain: SerpMeasurementChainRow,
  context: ChainContext,
  executor: Parameters<typeof serpMeasurementRepo.recordChainResult>[1],
  trigger: "arrival" | "tick",
): Promise<ChainStepResult> {
  const now = new Date();
  const queries = await serpMeasurementQueryRepo.listByChain(
    chain.id,
    executor,
  );
  const decision = decideChainStep({
    queries: queries.map((query) => ({
      seq: query.seq,
      status: query.status as ChainQueryStatus,
      dispatchedAt: query.dispatchedAt ?? chain.startedAt,
      positions: query.positions as ChainPositions | null,
      depthFetched: query.depthFetched,
    })),
    domains: context.domains,
    depth: DEFAULT_SERP_DEPTH,
    startedAt: chain.startedAt,
    now,
    stillBeSure: context.stillBeSure,
  });

  if (decision.kind === "finalize") {
    return {
      finalized: await writeChainResult(
        chain,
        queries,
        decision,
        executor,
        now,
      ),
      dispatch: null,
    };
  }

  if (trigger === "arrival") return { finalized: null, dispatch: null };

  if (decision.kind === "dispatch") {
    const queryId = await serpMeasurementQueryRepo.insertQuery(
      {
        chainId: chain.id,
        seq: decision.seq,
        dispatchedAt: now,
        depthRequested: DEFAULT_SERP_DEPTH,
      },
      executor,
    );
    await serpMeasurementChainRepo.setNextCheckAt(
      chain.id,
      decision.nextCheckAt,
      executor,
    );
    return {
      finalized: null,
      dispatch: { chainId: chain.id, queryId, seq: decision.seq },
    };
  }

  await serpMeasurementChainRepo.setNextCheckAt(
    chain.id,
    decision.nextCheckAt,
    executor,
  );
  return { finalized: null, dispatch: null };
}

export type DeliveredChainResult = {
  serpKeywordId: number;
  ranking: UpsertRankingInput | null;
  measurement: NewSerpMeasurementRow;
  items: readonly SerpResultItem[];
  crawledAt: Date | null;
  cost: number | null;
  resultCount: number | null;
  rawStorageKey: string | null;
};

export type ChainQueryResultInput = {
  queryId: number;
  providerTaskId: string | null;
} & (
  | { delivered: DeliveredChainResult; terminalFailure?: undefined }
  | {
      delivered?: undefined;
      terminalFailure: {
        depthRequested: number | null;
        statusCode: number | null;
        statusMessage: string;
      };
    }
);

function positionsOf(
  items: readonly SerpResultItem[],
  domains: readonly string[],
): ChainPositions {
  return Object.fromEntries(
    domains.map((domain) => [domain, ownRankForDomain(items, domain)]),
  );
}

function buildArrival(
  input: ChainQueryResultInput,
  domains: readonly string[],
  now: Date,
): serpMeasurementQueryRepo.ChainQueryArrival {
  if (input.delivered) {
    const { delivered } = input;
    return {
      status: delivered.measurement.status,
      providerTaskId: input.providerTaskId,
      crawledAt: delivered.crawledAt,
      receivedAt: now,
      depthRequested: delivered.measurement.depthRequested,
      depthFetched: delivered.measurement.depthFetched ?? null,
      errorCode: delivered.measurement.errorCode ?? null,
      costUsd: delivered.cost,
      rawStorageKey: delivered.rawStorageKey,
      positions: positionsOf(delivered.items, domains),
      payload: {
        ranking: delivered.ranking,
        measurement: delivered.measurement,
      },
    };
  }
  return {
    status: "failed",
    providerTaskId: input.providerTaskId,
    crawledAt: null,
    receivedAt: now,
    depthRequested: input.terminalFailure.depthRequested,
    depthFetched: null,
    errorCode: normalizeProviderError(
      input.terminalFailure.statusCode,
      input.terminalFailure.statusMessage,
    ),
    costUsd: null,
    rawStorageKey: null,
    positions: null,
    payload: null,
  };
}

/** The audit row for one query; the provider's own failure text if it failed. */
function queryAuditRow(
  input: ChainQueryResultInput,
  chain: SerpMeasurementChainRow,
  now: Date,
): NewSerpMeasurementRow {
  if (input.delivered) return input.delivered.measurement;
  const { depthRequested, statusCode, statusMessage } = input.terminalFailure;
  return buildMeasurementRow(
    {
      ...classifyMeasurement({
        depthRequested: depthRequested ?? DEFAULT_SERP_DEPTH,
        failedPages: [],
        empty: true,
      }),
      status: "failed",
    },
    {
      serpKeywordId: chain.serpKeywordId,
      date: chain.date,
      providerTaskId: input.providerTaskId,
      startedAt: chain.startedAt,
      finishedAt: now,
      retryCount: 0,
    },
    {
      errorCode: normalizeProviderError(statusCode, statusMessage),
      errorMessage: `DataForSEO status ${statusCode ?? "?"}: ${statusMessage}`,
    },
  );
}

/**
 * Takes in one delivered result of a chain query and advances the chain. All
 * delivery paths (postback, tick, reconcile sweeps) land here, so the same
 * query can arrive several times: only the first delivery writes the query and
 * produces its cost event.
 *
 * A query whose row is gone (its keyword was deleted) only closes its task-log
 * row. It never falls back to the single-query path.
 */
export async function recordChainQueryResult(
  input: ChainQueryResultInput,
): Promise<void> {
  const closeTaskLogRow = async () => {
    if (input.providerTaskId) {
      await serpTaskLogRepo.markRetrieved(input.providerTaskId);
    }
  };

  const query = await serpMeasurementQueryRepo.findById(input.queryId);
  const unit = query
    ? await serpMeasurementChainRepo.findUnitId(query.chainId)
    : null;
  if (query === null || unit === null) {
    await closeTaskLogRow();
    return;
  }

  const context = await loadChainContext(unit);
  const now = new Date();
  const arrival = buildArrival(input, context.domains, now);

  const result = await serpMeasurementChainRepo.withLockedChain(
    query.chainId,
    async ({ chain, tx }) => {
      const stillCollecting = chain.state === "collecting";
      const fresh = await serpMeasurementQueryRepo.recordArrival(
        query.id,
        // A result after the end is kept for analysis, never as a candidate.
        { ...arrival, payload: stillCollecting ? arrival.payload : null },
        tx,
      );
      if (input.providerTaskId) {
        await serpTaskLogRepo.markRetrieved(input.providerTaskId, tx);
      }
      const finalized =
        fresh && stillCollecting
          ? (await applyChainStep(chain, context, tx, "arrival")).finalized
          : null;
      return { fresh, chain, finalized };
    },
  );

  if (result === null) {
    await closeTaskLogRow();
    return;
  }

  // After the commit: the audit path has its own connection and a Redis
  // publish. A crash right here loses one event but can never count one twice.
  if (result.fresh) {
    await announceSerpFetch({
      row: queryAuditRow(input, result.chain, now),
      cost: input.delivered ? input.delivered.cost : null,
      resultCount: input.delivered ? input.delivered.resultCount : null,
      chain: { chainId: result.chain.id, seq: query.seq },
    });
  }
  if (result.finalized) {
    await announceMeasurementToProjects(result.finalized);
  }
}
