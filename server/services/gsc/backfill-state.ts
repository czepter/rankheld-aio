import type { GscBackfillRange } from "#server/utils/gsc-backfill-windows";
import type { GscLevel } from "~~/shared/types/gsc";

/**
 * The state of one level's `sync_jobs` row while its import runs window by
 * window. Pure: each function takes the row as it is and returns what to write,
 * and server/repositories/sync-job.repo.ts applies it under a row lock.
 */

export type BackfillWindow = GscBackfillRange & {
  index: number;
  count: number;
};

export type BackfillWindows = {
  total: number;
  done: number[];
  failed: number[];
  /** The windows of the run, newest first. */
  ranges: GscBackfillRange[];
};

export type BackfillPayload = {
  level: GscLevel;
  percentComplete: number;
  totalRowsWritten: number;
  windows: BackfillWindows;
};

type Row = {
  status: string;
  payload: unknown;
  startedAt: Date | null;
  errorMessage: string | null;
};

export function initialBackfillPayload(
  level: GscLevel,
  ranges: GscBackfillRange[],
): BackfillPayload {
  return {
    level,
    percentComplete: 0,
    totalRowsWritten: 0,
    windows: { total: ranges.length, done: [], failed: [], ranges },
  };
}

/** The payload of a windowed row; null for a row queued without windows. */
export function readBackfillPayload(payload: unknown): BackfillPayload | null {
  if (!payload || typeof payload !== "object") return null;
  return "windows" in payload ? (payload as BackfillPayload) : null;
}

export function isWindowSettled(windows: BackfillWindows, index: number) {
  return windows.done.includes(index) || windows.failed.includes(index);
}

export function isLevelSettled(windows: BackfillWindows) {
  return Array.from({ length: windows.total }, (_, index) => index).every(
    (index) => isWindowSettled(windows, index),
  );
}

/** The row's payload, rebuilt from the job when something replaced it. */
function payloadOf(
  row: Row,
  level: GscLevel,
  window: BackfillWindow,
): BackfillPayload {
  return (
    readBackfillPayload(row.payload) ?? {
      ...initialBackfillPayload(level, []),
      windows: { total: window.count, done: [], failed: [], ranges: [] },
    }
  );
}

/** Stays below 100 until every window is done. */
function percentOf(windows: BackfillWindows, currentShare: number) {
  if (windows.done.length === windows.total) return 100;
  const percent = Math.round(
    ((windows.done.length + currentShare) / windows.total) * 100,
  );
  return Math.min(percent, 99);
}

export function startWindow(
  row: Row,
  level: GscLevel,
  window: BackfillWindow,
  now: Date,
) {
  const payload = payloadOf(row, level, window);
  return {
    status: "running",
    startedAt: row.startedAt ?? now,
    completedAt: null,
    payload: {
      ...payload,
      percentComplete: percentOf(payload.windows, 0),
    },
  };
}

export function progressWindow(
  row: Row,
  level: GscLevel,
  window: BackfillWindow,
  share: number,
) {
  const payload = payloadOf(row, level, window);
  const { windows } = payload;
  return {
    status: "running",
    errorMessage: windows.failed.length ? row.errorMessage : null,
    payload: { ...payload, percentComplete: percentOf(windows, share) },
  };
}

export function completeWindow(
  row: Row,
  level: GscLevel,
  window: BackfillWindow,
  rows: number,
  now: Date,
) {
  const payload = payloadOf(row, level, window);
  if (payload.windows.done.includes(window.index)) return { payload };

  const windows = {
    ...payload.windows,
    done: [...payload.windows.done, window.index],
    failed: payload.windows.failed.filter((index) => index !== window.index),
  };
  const completed = windows.done.length === windows.total;
  const settled = isLevelSettled(windows);
  return {
    status: completed ? "completed" : settled ? "failed" : "running",
    completedAt: settled ? now : null,
    errorMessage: windows.failed.length ? row.errorMessage : null,
    payload: {
      ...payload,
      windows,
      percentComplete: percentOf(windows, 0),
      totalRowsWritten: payload.totalRowsWritten + rows,
    },
  };
}

/** The window waits for Google's quota; nothing is lost and nothing failed. */
export function deferWindow(
  row: Row,
  level: GscLevel,
  window: BackfillWindow,
  message: string,
) {
  const payload = payloadOf(row, level, window);
  return {
    status: payload.windows.done.length === 0 ? "queued" : "running",
    errorMessage: message,
    payload,
  };
}

export function failWindow(
  row: Row,
  level: GscLevel,
  window: BackfillWindow,
  message: string,
  now: Date,
) {
  const payload = payloadOf(row, level, window);
  const windows = {
    ...payload.windows,
    failed: [...new Set([...payload.windows.failed, window.index])],
  };
  const settled = isLevelSettled(windows);
  return {
    status: settled ? "failed" : "running",
    completedAt: settled ? now : null,
    errorMessage: message,
    payload: { ...payload, windows },
  };
}

/** Neighbouring window indexes merged into date ranges. */
export function mergeAdjacentWindows(
  ranges: GscBackfillRange[],
  indexes: number[],
): GscBackfillRange[] {
  const merged: (GscBackfillRange & { last: number })[] = [];

  for (const index of [...indexes].sort((a, b) => a - b)) {
    const range = ranges[index];
    if (!range) continue;
    const previous = merged.at(-1);
    if (previous && previous.last === index - 1) {
      // A higher index is older: it moves the start further back.
      previous.startDate = range.startDate;
      previous.last = index;
    } else {
      merged.push({ ...range, last: index });
    }
  }

  return merged.map(({ startDate, endDate }) => ({ startDate, endDate }));
}
