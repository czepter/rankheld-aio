import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import { db } from "#server/db";
import { serpMeasurementQueries } from "#server/db/schema.postgres";

export type SerpMeasurementQueryRow =
  typeof serpMeasurementQueries.$inferSelect;

type Executor = Omit<typeof db, "$client">;

/** Reserves one query slot of a chain before it is sent. */
export async function insertQuery(
  input: {
    chainId: number;
    seq: number;
    dispatchedAt: Date;
    depthRequested: number;
  },
  executor: Executor = db,
): Promise<number> {
  const rows = await executor
    .insert(serpMeasurementQueries)
    .values({ ...input, status: "pending" })
    .returning({ id: serpMeasurementQueries.id });
  return rows[0]!.id;
}

export async function findById(
  id: number,
): Promise<SerpMeasurementQueryRow | null> {
  const rows = await db
    .select()
    .from(serpMeasurementQueries)
    .where(eq(serpMeasurementQueries.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function findByProviderTaskId(
  providerTaskId: string,
): Promise<SerpMeasurementQueryRow | null> {
  const rows = await db
    .select()
    .from(serpMeasurementQueries)
    .where(eq(serpMeasurementQueries.providerTaskId, providerTaskId))
    .limit(1);
  return rows[0] ?? null;
}

/** Every query of a chain in sending order. */
export async function listByChain(
  chainId: number,
  executor: Executor = db,
): Promise<SerpMeasurementQueryRow[]> {
  return executor
    .select()
    .from(serpMeasurementQueries)
    .where(eq(serpMeasurementQueries.chainId, chainId))
    .orderBy(asc(serpMeasurementQueries.seq));
}

/** Queries of a chain that were sent and can still be fetched from the provider. */
export async function listOpenWithTaskId(
  chainId: number,
): Promise<{ id: number; providerTaskId: string }[]> {
  const rows = await db
    .select({
      id: serpMeasurementQueries.id,
      providerTaskId: serpMeasurementQueries.providerTaskId,
    })
    .from(serpMeasurementQueries)
    .where(
      and(
        eq(serpMeasurementQueries.chainId, chainId),
        eq(serpMeasurementQueries.status, "pending"),
        isNotNull(serpMeasurementQueries.providerTaskId),
      ),
    );
  return rows.map((row) => ({
    id: row.id,
    providerTaskId: row.providerTaskId!,
  }));
}

export async function setProviderTaskId(
  id: number,
  providerTaskId: string,
): Promise<void> {
  await db
    .update(serpMeasurementQueries)
    .set({ providerTaskId })
    .where(eq(serpMeasurementQueries.id, id));
}

/**
 * The query could not be sent. It keeps its slot and `received_at` stays null,
 * so a result that does arrive (the provider may have accepted the task before
 * the connection failed) is still taken in and billed once.
 */
export async function markSendFailed(
  id: number,
  errorCode: string,
): Promise<void> {
  await db
    .update(serpMeasurementQueries)
    .set({ status: "failed", errorCode })
    .where(eq(serpMeasurementQueries.id, id));
}

export type ChainQueryArrival = {
  status: string;
  providerTaskId: string | null;
  crawledAt: Date | null;
  receivedAt: Date;
  depthRequested: number | null;
  depthFetched: number | null;
  errorCode: string | null;
  costUsd: number | null;
  rawStorageKey: string | null;
  positions: unknown;
  payload: unknown;
};

/**
 * Takes in a delivered result exactly once: postback, tick and sweeps can all
 * deliver the same query, and only the delivery that finds `received_at` empty
 * writes. Returns whether this was that delivery. Everything that must happen
 * once per query (the cost event) hangs off this answer.
 */
export async function recordArrival(
  id: number,
  arrival: ChainQueryArrival,
  executor: Executor,
): Promise<boolean> {
  const rows = await executor
    .update(serpMeasurementQueries)
    .set(arrival)
    .where(
      and(
        eq(serpMeasurementQueries.id, id),
        isNull(serpMeasurementQueries.receivedAt),
      ),
    )
    .returning({ id: serpMeasurementQueries.id });
  return rows.length > 0;
}

export async function clearPayloads(
  chainId: number,
  executor: Executor,
): Promise<void> {
  await executor
    .update(serpMeasurementQueries)
    .set({ payload: null })
    .where(eq(serpMeasurementQueries.chainId, chainId));
}

/** Which of these provider task ids belong to a chain query. */
export async function findKnownProviderTaskIds(
  providerTaskIds: string[],
): Promise<Set<string>> {
  if (providerTaskIds.length === 0) return new Set();
  const rows = await db
    .select({ providerTaskId: serpMeasurementQueries.providerTaskId })
    .from(serpMeasurementQueries)
    .where(inArray(serpMeasurementQueries.providerTaskId, providerTaskIds));
  return new Set(rows.flatMap((row) => row.providerTaskId ?? []));
}
