import * as syncJobRepo from "#server/repositories/sync-job.repo";

import type { GscLevel } from "~/shared/types/gsc";

/**
 * Thin service wrappers for server/workers/processors/gsc-backfill.ts. The
 * processor keeps its own pagination/chunking/progress-event orchestration
 * (including `chunkRowsForInsert`, which stays there — it is pure array
 * chunking with no I/O and is unit-tested directly against the processor
 * export); only the database-touching steps route through here.
 *
 * GSC property lookup and "mark synced" reuse
 * server/services/gsc/incremental-sync.ts's `loadGscPropertyForSync` /
 * `markGscPropertySynced` — both processors ran the identical query, so
 * there is no backfill-specific version to duplicate here.
 */

export async function updateBackfillJobStatus(
  projectGscPropertyId: number,
  level: GscLevel,
  values: Parameters<typeof syncJobRepo.updateLatestByPropertyAndKind>[2],
): Promise<void> {
  await syncJobRepo.updateLatestByPropertyAndKind(
    projectGscPropertyId,
    `gsc-backfill:${level}`,
    values,
  );
}

/**
 * Moved verbatim from `loadCompletedUnassignedBackfillLevels` in
 * server/workers/processors/gsc-backfill.ts: for each relevant level kind,
 * take the NEWEST row's status (rows come back newest-id-first) and treat
 * the level as completed only if that newest row is `status === "completed"`.
 */
export async function loadCompletedUnassignedBackfillLevels(
  projectGscPropertyId: number,
  relevantLevels: GscLevel[],
): Promise<Set<GscLevel>> {
  const relevantKinds = relevantLevels.map((level) => `gsc-backfill:${level}`);
  const latestRows = await syncJobRepo.latestRowsByPropertyAndKinds(
    projectGscPropertyId,
    relevantKinds,
  );
  const latestStatusByKind = new Map<string, string>();

  for (const row of latestRows) {
    if (!latestStatusByKind.has(row.kind)) {
      latestStatusByKind.set(row.kind, row.status);
    }
  }

  const completedLevels = new Set<GscLevel>();
  const relevantSet = new Set(relevantLevels);

  for (const [kind, status] of latestStatusByKind) {
    if (status !== "completed") continue;

    const level = kind.replace("gsc-backfill:", "") as GscLevel;
    if (relevantSet.has(level)) {
      completedLevels.add(level);
    }
  }

  return completedLevels;
}
