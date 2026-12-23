import * as syncJobRepo from "#server/repositories/sync-job.repo";
import {
  completeWindow,
  deferWindow,
  failWindow,
  initialBackfillPayload,
  isLevelSettled,
  isWindowSettled,
  mergeAdjacentWindows,
  progressWindow,
  readBackfillPayload,
  startWindow,
  type BackfillWindow,
} from "#server/services/gsc/backfill-state";
import {
  enqueueGscBackfill,
  GSC_BACKFILL_LEVELS,
} from "#server/utils/gsc-sync";
import {
  gscBackfillWindows,
  type GscBackfillRange,
} from "#server/utils/gsc-backfill-windows";

import type { GscLevel } from "~~/shared/types/gsc";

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

const backfillKind = (level: GscLevel) => `gsc-backfill:${level}`;

/**
 * Writes the seven level rows of a new run and queues its jobs. Both ways into
 * a backfill (connecting a property and the manual sync) come through here.
 */
export async function queueGscBackfillRun(args: {
  projectId: number;
  projectGscPropertyId: number;
  backfillMonths: number;
}): Promise<void> {
  const windows = gscBackfillWindows(
    new Date().toISOString().slice(0, 10),
    args.backfillMonths,
  );
  const rows = await syncJobRepo.insertJobs(
    GSC_BACKFILL_LEVELS.map((level) => ({
      projectId: args.projectId,
      projectGscPropertyId: args.projectGscPropertyId,
      kind: backfillKind(level),
      status: "queued",
      payload: initialBackfillPayload(level, windows),
    })),
  );
  const idByKind = new Map(rows.map((row) => [row.kind, row.id]));

  await enqueueGscBackfill({
    projectId: args.projectId,
    projectGscPropertyId: args.projectGscPropertyId,
    windows,
    syncJobIds: Object.fromEntries(
      GSC_BACKFILL_LEVELS.map((level) => [
        level,
        idByKind.get(backfillKind(level))!,
      ]),
    ) as Record<GscLevel, number>,
  });
}

/**
 * A job is superseded once the property was reconnected or restarted: a newer
 * row exists for its level. A job from before the windows is superseded by any
 * windowed run.
 */
export async function isBackfillJobSuperseded(
  projectGscPropertyId: number,
  level: GscLevel,
  syncJobId: number | undefined,
): Promise<boolean> {
  const latest = await syncJobRepo.latestByPropertyAndKind(
    projectGscPropertyId,
    backfillKind(level),
  );
  if (!latest) return false;
  return syncJobId === undefined
    ? readBackfillPayload(latest.payload) !== null
    : latest.id > syncJobId;
}

/** The newest row of each level, with its windowed payload if it has one. */
async function latestRunRows(projectGscPropertyId: number) {
  const rows = await syncJobRepo.latestRowsByPropertyAndKinds(
    projectGscPropertyId,
    GSC_BACKFILL_LEVELS.map(backfillKind),
  );
  return GSC_BACKFILL_LEVELS.flatMap((level) => {
    const row = rows.find((entry) => entry.kind === backfillKind(level));
    return row ? [{ level, payload: readBackfillPayload(row.payload) }] : [];
  });
}

/** Whether the newest window of every level is done or finally failed. */
export async function isFirstWindowSettled(
  projectGscPropertyId: number,
): Promise<boolean> {
  const rows = await latestRunRows(projectGscPropertyId);
  return rows.every(
    ({ payload }) => payload && isWindowSettled(payload.windows, 0),
  );
}

export async function loadLevelsWithFirstWindowDone(
  projectGscPropertyId: number,
): Promise<GscLevel[]> {
  const rows = await latestRunRows(projectGscPropertyId);
  return rows
    .filter(({ payload }) => payload?.windows.done.includes(0))
    .map(({ level }) => level);
}

/**
 * What is left to derive once a whole run is settled; null while it is not, or
 * when no older window holds anything.
 */
export async function planOlderWindowFollowUps(
  projectGscPropertyId: number,
  requiredDeriveLevels: GscLevel[],
): Promise<{
  brandRange: GscBackfillRange;
  deriveRanges: GscBackfillRange[];
} | null> {
  const rows = await latestRunRows(projectGscPropertyId);
  const payloads = rows.flatMap(({ level, payload }) =>
    payload ? [{ level, windows: payload.windows }] : [],
  );
  if (
    payloads.length !== GSC_BACKFILL_LEVELS.length ||
    !payloads.every(({ windows }) => isLevelSettled(windows))
  ) {
    return null;
  }
  if (!payloads.some(({ windows }) => windows.done.some((i) => i > 0))) {
    return null;
  }

  const ranges = payloads[0]!.windows.ranges;
  if (ranges.length < 2) return null;

  const derivable = ranges
    .map((_, index) => index)
    .filter(
      (index) =>
        index > 0 &&
        requiredDeriveLevels.every((level) =>
          payloads
            .find((entry) => entry.level === level)!
            .windows.done.includes(index),
        ),
    );

  return {
    brandRange: {
      startDate: ranges.at(-1)!.startDate,
      endDate: ranges[1]!.endDate,
    },
    deriveRanges: mergeAdjacentWindows(ranges, derivable),
  };
}

type BackfillRowTarget = {
  projectGscPropertyId: number;
  level: GscLevel;
  syncJobId?: number;
  window?: BackfillWindow;
};

/** Which windows of the job's row are already imported. */
export async function loadDoneWindows(syncJobId: number): Promise<number[]> {
  const row = await syncJobRepo.findById(syncJobId);
  return readBackfillPayload(row?.payload)?.windows.done ?? [];
}

/**
 * The writes of one job to its level row. A windowed job changes its own row
 * under a lock; a job queued before the windows writes the newest row of its
 * level, in the shape it always had.
 */
export function backfillRowWriter(target: BackfillRowTarget) {
  const { projectGscPropertyId, level, syncJobId, window } = target;
  const legacy = async (
    values: Parameters<typeof updateBackfillJobStatus>[2],
  ): Promise<void> => {
    // The property may have been reconnected while this job ran; the newest row
    // then belongs to the windowed run.
    if (await isBackfillJobSuperseded(projectGscPropertyId, level, undefined)) {
      return;
    }
    await updateBackfillJobStatus(projectGscPropertyId, level, values);
  };
  const windowed =
    window && syncJobId !== undefined ? { window, syncJobId } : null;
  const apply = (
    reduce: (
      row: syncJobRepo.SyncJobRow,
      window: BackfillWindow,
    ) => Partial<syncJobRepo.SyncJobRow>,
  ) =>
    syncJobRepo.updateByIdLocked(windowed!.syncJobId, (row) =>
      reduce(row, windowed!.window),
    );

  return {
    async started(): Promise<void> {
      if (!windowed) {
        await legacy({
          status: "running",
          startedAt: new Date(),
          payload: { level, percentComplete: 0 },
        });
        return;
      }
      await apply((row, w) => startWindow(row, level, w, new Date()));
    },

    /** `share` is how much of the current window is fetched, 0 to 1. */
    async progress(share: number): Promise<number> {
      if (!windowed) {
        const percentComplete = share * 100;
        await legacy({
          status: "running",
          payload: { level, percentComplete },
        });
        return percentComplete;
      }
      const result = await apply((row, w) =>
        progressWindow(row, level, w, share),
      );
      return readBackfillPayload(result?.after.payload)?.percentComplete ?? 0;
    },

    /**
     * Records the fetched window. `levelRows` is the level's total when this
     * window completed it, otherwise null.
     */
    async completed(rows: number): Promise<{ levelRows: number | null }> {
      if (!windowed) {
        await legacy({
          status: "completed",
          completedAt: new Date(),
          payload: { level, percentComplete: 100, totalRowsWritten: rows },
        });
        return { levelRows: rows };
      }
      const result = await apply((row, w) =>
        completeWindow(row, level, w, rows, new Date()),
      );
      const newlyCompleted =
        result?.after.status === "completed" &&
        result.before.status !== "completed";
      return {
        levelRows: newlyCompleted
          ? (readBackfillPayload(result.after.payload)?.totalRowsWritten ?? 0)
          : null,
      };
    },

    async deferred(message: string): Promise<void> {
      if (!windowed) {
        await legacy({ status: "queued", errorMessage: message });
        return;
      }
      await apply((row, w) => deferWindow(row, level, w, message));
    },

    /** A failed attempt that BullMQ will repeat. */
    async retrying(message: string): Promise<void> {
      if (!windowed) {
        await legacy({ status: "running", errorMessage: message });
        return;
      }
      await apply(() => ({ status: "running", errorMessage: message }));
    },

    /**
     * A final failure. `alreadyReported` is true when the level already has a
     * failed window with the same message, so one cause is one log line.
     */
    async failed(message: string): Promise<{ alreadyReported: boolean }> {
      if (!windowed) {
        await legacy({ status: "failed", errorMessage: message });
        return { alreadyReported: false };
      }
      const result = await apply((row, w) =>
        failWindow(row, level, w, message, new Date()),
      );
      const before = result?.before;
      return {
        alreadyReported:
          before?.errorMessage === message &&
          (readBackfillPayload(before.payload)?.windows.failed.length ?? 0) > 0,
      };
    },
  };
}
