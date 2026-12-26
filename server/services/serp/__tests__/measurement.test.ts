/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findByUnitDate: vi.fn(async () => null as unknown),
  recordFailedResult: vi.fn(async () => undefined),
  insertIgnoringDuplicates: vi.fn(async (rows: unknown[]) => rows.length),
  listActiveUnitsLackingRowOn: vi.fn(
    async (_date: string) =>
      [] as {
        id: number;
        fetchFrequency: string;
        lastRowDate: string | null;
        measuredNextDay?: boolean;
      }[],
  ),
  markRetrieved: vi.fn(),
  findEnqueuedAt: vi.fn(async () => null as Date | null),
  listProjectIdsBySerpKeywordId: vi.fn(async () => [{ projectId: 9 }]),
  recordWorkerTaskEvent: vi.fn(async () => true),
  publishProjectEvent: vi.fn(async () => undefined),
  queueAdd: vi.fn(async () => undefined),
}));

vi.mock("#server/repositories/serp-measurement.repo", () => ({
  findByUnitDate: mocks.findByUnitDate,
  recordFailedResult: mocks.recordFailedResult,
  insertIgnoringDuplicates: mocks.insertIgnoringDuplicates,
  listActiveUnitsLackingRowOn: mocks.listActiveUnitsLackingRowOn,
}));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findEnqueuedAt: mocks.findEnqueuedAt,
  markRetrieved: mocks.markRetrieved,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listProjectIdsBySerpKeywordId: mocks.listProjectIdsBySerpKeywordId,
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/services/events/project-events", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("#server/services/events/project-events")
  >()),
  publishProjectEvent: mocks.publishProjectEvent,
}));
vi.mock("#server/workers/queues", () => ({
  queues: { serpEnqueue: { add: mocks.queueAdd } },
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import {
  classifyParsedPayload,
  fillMissingMeasurements,
  isMissedOn,
  isUnitDueOn,
  planRetry,
  recordAbandonedTasks,
  recordTaskFailure,
} from "../measurement";

const items = (ranks: number[]) =>
  ranks.map((rank) => ({
    rank,
    url: `https://e.com/${rank}`,
    domain: "e.com",
    title: "t",
  })) as never;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findByUnitDate.mockResolvedValue(null);
});

describe("classifyParsedPayload", () => {
  it("is ok for a complete result", () => {
    const result = classifyParsedPayload({
      items: items(range(1, 20)),
      depthRequested: 20,
    });
    expect(result.classification.status).toBe("ok");
    expect(result.errorCode).toBeNull();
  });

  it("is empty with empty_response for a 200 without organic results", () => {
    const result = classifyParsedPayload({ items: [], depthRequested: 20 });
    expect(result.classification.status).toBe("empty");
    expect(result.errorCode).toBe("empty_response");
  });

  it("is partial with the hole page named when a middle page is missing", () => {
    const result = classifyParsedPayload({
      items: items([...range(1, 10), ...range(21, 30)]),
      depthRequested: 30,
    });
    expect(result.classification).toMatchObject({
      status: "partial",
      depthFetched: 10,
      failedPages: [2],
    });
    expect(result.errorMessage).toContain("[2]");
  });

  // RANKH-115: on 2026-12-16/17 lists asked for 50 ended at position 30 and
  // were stored as ok with depth 50, so a page on 31-50 read as "not found".
  it("stores the delivered depth of a list that ends before the requested depth", () => {
    const result = classifyParsedPayload({
      items: items(range(1, 30)),
      depthRequested: 50,
    });
    expect(result.classification).toMatchObject({
      status: "partial",
      depthRequested: 50,
      depthFetched: 30,
      pagesRequested: 5,
      pagesOk: 3,
      failedPages: [],
    });
  });

  it("counts a list whose last page is short as delivered to the depth", () => {
    // Google shows fewer than ten organic results on many pages.
    const result = classifyParsedPayload({
      items: items(range(1, 46)),
      depthRequested: 50,
    });
    expect(result.classification).toMatchObject({
      status: "ok",
      depthFetched: 50,
    });
  });

  it("falls back to the configured depth when the payload does not echo one", () => {
    const result = classifyParsedPayload({
      items: items(range(1, 20)),
      depthRequested: null,
    });
    expect(result.classification.depthRequested).toBe(20);
  });
});

describe("isUnitDueOn", () => {
  it("high is always due; medium/low follow their window", () => {
    expect(isUnitDueOn("high", "2026-10-06", "2026-10-07")).toBe(true);
    expect(isUnitDueOn("medium", "2026-10-06", "2026-10-07")).toBe(false);
    expect(isUnitDueOn("medium", "2026-09-30", "2026-10-07")).toBe(true);
    expect(isUnitDueOn("low", "2026-09-30", "2026-10-07")).toBe(false);
    expect(isUnitDueOn("low", null, "2026-10-07")).toBe(true);
  });
});

describe("isMissedOn", () => {
  const weekly = (measuredNextDay: boolean | null) => ({
    fetchFrequency: "medium",
    lastRowDate: "2026-09-29",
    measuredNextDay,
  });

  it("forgives a weekly run that came the day after", () => {
    expect(isMissedOn(weekly(true), "2026-10-06")).toBe(false);
  });

  it("waits for the day after before it judges a due weekly unit", () => {
    expect(isMissedOn(weekly(null), "2026-10-06")).toBe(false);
    expect(isMissedOn(weekly(false), "2026-10-06")).toBe(true);
  });

  it("flags a weekly unit more than a day late at once", () => {
    expect(isMissedOn(weekly(null), "2026-10-07")).toBe(true);
  });

  it("gives a monthly unit the same day", () => {
    const monthly = (measuredNextDay: boolean | null) => ({
      fetchFrequency: "low",
      lastRowDate: "2026-09-06",
      measuredNextDay,
    });
    expect(isMissedOn(monthly(true), "2026-10-06")).toBe(false);
    expect(isMissedOn(monthly(false), "2026-10-06")).toBe(true);
  });

  it("forgives nothing to a daily unit or one never measured", () => {
    expect(
      isMissedOn(
        {
          fetchFrequency: "high",
          lastRowDate: "2026-10-05",
          measuredNextDay: true,
        },
        "2026-10-06",
      ),
    ).toBe(true);
    expect(
      isMissedOn(
        { fetchFrequency: "medium", lastRowDate: null, measuredNextDay: true },
        "2026-10-06",
      ),
    ).toBe(true);
  });

  it("is no miss on a day that was not due", () => {
    expect(isMissedOn(weekly(false), "2026-10-05")).toBe(false);
  });
});

describe("fillMissingMeasurements", () => {
  // 2026-10-07 12:00 UTC: grace passed, the closed days are 10-06, 10-05, 10-04.
  const now = new Date("2026-10-07T12:00:00Z");

  // RANKH-161: the same-day catch-up posts until 20:30 UTC, so a day may not
  // be judged before then; it is judged from 06:00 UTC of the next day.
  it("does not judge a day before the catch-up window of that day is over", async () => {
    const judged = async (at: string) => {
      mocks.listActiveUnitsLackingRowOn.mockClear();
      mocks.listActiveUnitsLackingRowOn.mockResolvedValue([]);
      await fillMissingMeasurements(new Date(at));
      return mocks.listActiveUnitsLackingRowOn.mock.calls.map(
        ([date]) => date as string,
      );
    };
    for (const at of [
      "2026-12-25T20:30:00Z",
      "2026-12-25T23:59:59Z",
      "2026-12-26T05:59:59Z",
    ]) {
      expect(await judged(at)).not.toContain("2026-12-25");
    }
    expect(await judged("2026-12-26T06:00:00Z")).toContain("2026-12-25");
  });

  it("writes failed/unknown rows for due units without a row", async () => {
    mocks.listActiveUnitsLackingRowOn.mockImplementation(
      async (date: string) =>
        date === "2026-10-06"
          ? [
              { id: 2, fetchFrequency: "high", lastRowDate: "2026-10-05" },
              { id: 4, fetchFrequency: "high", lastRowDate: null },
            ]
          : [],
    );

    const result = await fillMissingMeasurements(now);

    expect(result).toEqual({ dates: ["2026-10-06"], inserted: 2 });
    const rows = mocks.insertIgnoringDuplicates.mock.calls[0]![0] as {
      serpKeywordId: number;
      date: string;
      status: string;
      errorCode: string;
      providerTaskId: string | null;
    }[];
    expect(rows.map((r) => r.serpKeywordId)).toEqual([2, 4]);
    expect(rows[0]).toMatchObject({
      date: "2026-10-06",
      status: "failed",
      errorCode: "unknown",
      depthFetched: 0,
      providerTaskId: null,
    });
  });

  it("does not flag a weekly unit measured two days ago", async () => {
    mocks.listActiveUnitsLackingRowOn.mockImplementation(
      async (date: string) =>
        date === "2026-10-06"
          ? [{ id: 7, fetchFrequency: "medium", lastRowDate: "2026-10-04" }]
          : [],
    );
    const result = await fillMissingMeasurements(now);
    expect(result.inserted).toBe(0);
    expect(mocks.insertIgnoringDuplicates).not.toHaveBeenCalled();
  });

  it("judges a weekly unit due on the newest closed day only the day after", async () => {
    const due = { id: 7, fetchFrequency: "medium" };
    mocks.listActiveUnitsLackingRowOn.mockImplementation(
      async (date: string) =>
        date === "2026-10-06"
          ? [{ ...due, lastRowDate: "2026-09-29", measuredNextDay: false }]
          : date === "2026-10-05"
            ? [{ ...due, lastRowDate: "2026-09-28", measuredNextDay: true }]
            : date === "2026-10-04"
              ? [{ ...due, lastRowDate: "2026-09-27", measuredNextDay: false }]
              : [],
    );
    const result = await fillMissingMeasurements(now);
    expect(result).toEqual({ dates: ["2026-10-04"], inserted: 1 });
  });

  it("leaves the current window open: nothing is closed within the grace period", async () => {
    mocks.listActiveUnitsLackingRowOn.mockResolvedValue([]);
    await fillMissingMeasurements(new Date("2026-10-07T03:00:00Z"));
    const checked = mocks.listActiveUnitsLackingRowOn.mock.calls.map(
      (call) => call[0],
    );
    expect(checked).toEqual(["2026-10-05", "2026-10-04", "2026-10-03"]);
  });
});

describe("recordAbandonedTasks", () => {
  it("files a timeout failure on the day the task was enqueued", async () => {
    await recordAbandonedTasks([
      {
        providerTaskId: "t-1",
        serpKeywordId: 5,
        enqueuedAt: new Date("2026-10-01T04:00:03Z"),
      },
    ]);
    const [rows] = mocks.insertIgnoringDuplicates.mock.calls[0]!;
    expect((rows as unknown[])[0]).toMatchObject({
      serpKeywordId: 5,
      date: "2026-10-01",
      status: "failed",
      errorCode: "timeout",
      providerTaskId: "t-1",
    });
  });
});

describe("recordTaskFailure", () => {
  const base = {
    serpKeywordId: 3,
    providerTaskId: "t-9",
    depthRequested: 20,
  };

  it("ignores an in-flight task", async () => {
    await recordTaskFailure({
      ...base,
      statusCode: 40602,
      statusMessage: "Task In Queue.",
    });
    expect(mocks.recordFailedResult).not.toHaveBeenCalled();
    expect(mocks.recordWorkerTaskEvent).not.toHaveBeenCalled();
  });

  it("records a terminal provider error as failed with a normalised code", async () => {
    await recordTaskFailure({
      ...base,
      statusCode: 50000,
      statusMessage: "Internal Error",
    });
    expect(mocks.recordFailedResult).toHaveBeenCalledWith(
      expect.objectContaining({
        providerTaskId: "t-9",
        measurement: expect.objectContaining({
          status: "failed",
          depthFetched: 0,
          errorCode: "provider_error",
          errorMessage: "DataForSEO status 50000: Internal Error",
        }),
      }),
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ type: "serp-measurement-failed" }),
    );
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failure",
        summary: expect.objectContaining({
          status: "failed",
          errorCode: "provider_error",
        }),
      }),
    );
  });

  it("never downgrades a day that already holds a real result", async () => {
    mocks.findByUnitDate.mockResolvedValue({ status: "ok", retryCount: 0 });
    await recordTaskFailure({
      ...base,
      statusCode: 50000,
      statusMessage: "boom",
    });
    expect(mocks.recordFailedResult).not.toHaveBeenCalled();
    expect(mocks.markRetrieved).toHaveBeenCalledWith(base.providerTaskId);
  });
});

describe("planRetry", () => {
  it("schedules a delayed re-enqueue and returns the incremented count", async () => {
    expect(await planRetry(8, 0)).toBe(1);
    expect(mocks.queueAdd).toHaveBeenCalledWith(
      expect.stringContaining("serp-retry-8-"),
      { serpKeywordIds: [8], triggeredBy: "measurement-retry" },
      { delay: 5 * 60 * 1000 },
    );
  });

  it("backs off exponentially", async () => {
    await planRetry(8, 1);
    expect(mocks.queueAdd).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      { delay: 10 * 60 * 1000 },
    );
  });

  it("stops at the retry limit without enqueueing", async () => {
    expect(await planRetry(8, 2)).toBe(2);
    expect(mocks.queueAdd).not.toHaveBeenCalled();
  });

  it("keeps the old count when the queue is unreachable", async () => {
    mocks.queueAdd.mockRejectedValueOnce(new Error("redis down"));
    expect(await planRetry(8, 0)).toBe(0);
  });
});
