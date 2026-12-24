import { beforeEach, describe, expect, it, vi } from "vitest";

const insertValuesMock = vi.fn();
const insertOnConflictMock = vi.fn(async () => undefined);
const insertMock = vi.fn(() => ({ values: insertValuesMock }));

const updateWhereMock = vi.fn(async () => undefined);
const updateSetMock = vi.fn(() => ({ where: updateWhereMock }));
const updateMock = vi.fn(() => ({ set: updateSetMock }));

const selectWhereMock = vi.fn(async () => []);
const selectFromMock = vi.fn(() => ({ where: selectWhereMock }));
const selectMock = vi.fn(() => ({ from: selectFromMock }));

const dbMock = {
  insert: insertMock,
  update: updateMock,
  select: selectMock,
};

const recordWorkerTaskEventMock = vi.fn(async () => true);
const publishProjectEventMock = vi.fn(async () => undefined);
const createSerpMeasurementCompleteEventMock = vi.fn((serpKeywordId, date) => ({
  type: "serp-measurement-complete",
  serpKeywordId,
  date,
}));

// Own positions are stored with the ranking; their computation is covered in
// own-positions.test.ts and the write-path itests.
vi.mock("#server/services/serp/own-positions", () => ({
  ownPositionRowsForRanking: async () => [],
}));
vi.mock("#server/repositories/serp-day-withheld.repo", () => ({
  copyToDate: vi.fn(async () => undefined),
}));
vi.mock("#server/db", () => ({ db: dbMock }));
// The real logger validates the whole server env on first use.
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("~~/server/db", () => ({ db: dbMock }));

vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: recordWorkerTaskEventMock,
}));

vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: publishProjectEventMock,
  createSerpMeasurementCompleteEvent: createSerpMeasurementCompleteEventMock,
  createSerpMeasurementPartialEvent: vi.fn(),
  createSerpMeasurementFailedEvent: vi.fn(),
}));

// Ranking upsert + measurement + retrieval mark + last_measured_at are one
// repo transaction now; the transaction itself is covered by the integration
// test, the audit-ordering contract is pinned here against the repo boundary.
const recordMeasuredResultMock = vi.fn(async (_input: unknown) => undefined);
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  recordMeasuredResult: recordMeasuredResultMock,
  recordFailedResult: vi.fn(async () => undefined),
  findByUnitDate: vi.fn(async () => null),
}));
vi.mock("#server/services/serp/measurement", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#server/services/serp/measurement")>();
  return {
    ...actual,
    resolveStartedAt: async (_id: string | null, fallback: Date) => fallback,
    planRetry: async (_id: number, previous: number) => previous,
  };
});
vi.mock("#server/services/serp/miss-recheck", () => ({
  shouldRecheckMiss: async () => false,
}));

vi.mock("h3", () => ({
  defineEventHandler: (handler: unknown) => handler,
  getRouterParam: (event: { params: Record<string, string> }, key: string) =>
    event.params[key],
  readRawBody: async (event: { rawBody: unknown }) => event.rawBody,
}));

// Was a `vi.stubGlobal("useStorage", ...)`: raw payload storage moved off the
// Nitro auto-import onto a real client both entry points import.
const storageSetItemMock = vi.fn(async () => undefined);
vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({ setItem: storageSetItemMock }),
}));

/** `.where(...).limit(1)`, the shape of the `serp_task_log` existence check. */
const taskLogAnswer = (rows: unknown[]) =>
  ({ limit: async () => rows }) as unknown as Promise<never[]>;

function buildPayload(overrides: { cost?: number; tag?: string } = {}) {
  return {
    tasks: [
      {
        id: "task-123",
        tag: overrides.tag ?? "run-abc:42",
        cost: overrides.cost ?? 0.006,
        // one page asked for, so the one result below is a complete list
        data: { depth: 10 },
        result: [
          {
            keyword: "seo tool",
            items: [
              {
                type: "organic",
                rank_group: 1,
                url: "https://example.com/seo",
                domain: "example.com",
                title: "Example SEO",
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("POST /api/serp/postback/[secret] cost audit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATAFORSEO_POSTBACK_SECRET = "test-secret";

    insertValuesMock.mockReturnValue({
      onConflictDoUpdate: insertOnConflictMock,
    });
    updateSetMock.mockReturnValue({ where: updateWhereMock });
    selectFromMock.mockReturnValue({ where: selectWhereMock });
    selectWhereMock.mockResolvedValue([]);
  });

  it("records a worker_task_events audit row with the parsed cost", async () => {
    const handler = (await import("../[secret].post")).default;

    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(buildPayload({ cost: 0.006 }))),
    } as never);

    expect(result).toEqual({ ok: true });
    expect(recordWorkerTaskEventMock).toHaveBeenCalledTimes(1);
    expect(recordWorkerTaskEventMock).toHaveBeenCalledWith({
      source: "api",
      eventType: "completed",
      taskName: "serp-fetch",
      status: "success",
      summary: {
        serpKeywordId: 42,
        cost: 0.006,
        resultCount: 1,
        providerTaskId: "task-123",
        status: "ok",
        projectEventType: "serp-measurement-complete",
        depthFetched: 10,
        depthRequested: 10,
        failedPages: [],
        errorCode: null,
        retryCount: 0,
        restoredFromWeb: false,
      },
    });
  });

  it("writes the audit event after the measurement transaction", async () => {
    const handler = (await import("../[secret].post")).default;
    const callOrder: string[] = [];

    recordMeasuredResultMock.mockImplementation(async () => {
      callOrder.push("measurement-tx");
    });
    recordWorkerTaskEventMock.mockImplementation(async () => {
      callOrder.push("audit");
      return true;
    });

    await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(buildPayload())),
    } as never);

    // One transaction covers the ranking upsert, serpKeywords.lastMeasuredAt
    // and serpTaskLog.retrievedAt (so the reconcile sweep can tell this task
    // was already delivered via postback); the audit row follows it.
    expect(callOrder).toEqual(["measurement-tx", "audit"]);
  });

  it("acknowledges a foreign task without an audit event or a raw copy", async () => {
    selectWhereMock.mockReturnValueOnce(taskLogAnswer([]));
    const handler = (await import("../[secret].post")).default;

    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(
        JSON.stringify(buildPayload({ tag: "seo tool|DE|2026-11-29" })),
      ),
    } as never);

    // a returned body, not a throw: the provider gets a 200
    expect(result).toEqual({ ok: false, reason: "foreign-task" });
    expect(recordWorkerTaskEventMock).not.toHaveBeenCalled();
    expect(recordMeasuredResultMock).not.toHaveBeenCalled();
    expect(storageSetItemMock).not.toHaveBeenCalled();
  });

  it("does not record an audit event for an unresolved tag", async () => {
    // a logged task, so the tag alone decides the unit
    selectWhereMock.mockReturnValueOnce(
      taskLogAnswer([{ providerTaskId: "task-123" }]),
    );
    const handler = (await import("../[secret].post")).default;

    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(
        JSON.stringify(buildPayload({ tag: "run-abc:not-a-number" })),
      ),
    } as never);

    expect(result).toEqual({ ok: false, reason: "unresolved-tag" });
    expect(recordWorkerTaskEventMock).not.toHaveBeenCalled();
  });

  // h3 v2's readRawBody(event, false) resolves via event.req.arrayBuffer(),
  // giving a plain Uint8Array — not a Node Buffer. `Buffer.isBuffer()` is
  // false for that, so the handler must not rely on it to detect binary
  // bodies (it silently fell through to an empty string and a 400 on every
  // real postback in production before this test existed).
  it("parses a real DataForSEO body delivered as a plain Uint8Array (h3 v2 shape)", async () => {
    const handler = (await import("../[secret].post")).default;
    const bytes = new TextEncoder().encode(
      JSON.stringify(buildPayload({ cost: 0.006 })),
    );

    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: new Uint8Array(bytes),
    } as never);

    expect(result).toEqual({ ok: true });
    expect(recordWorkerTaskEventMock).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/serp/postback/[secret] goto payloads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATAFORSEO_POSTBACK_SECRET = "test-secret";
  });

  it("defers a payload with goto urls to the reconcile sweep without importing", async () => {
    const handler = (await import("../[secret].post")).default;
    const payload = buildPayload();
    payload.tasks[0]!.result[0]!.items[0]!.url =
      "https://google.com/goto?url=https%3A%2F%2Fexample.com%2Fseo";

    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(payload)),
    } as never);

    expect(result).toEqual({ ok: true, deferred: "goto-resolve" });
    expect(recordMeasuredResultMock).not.toHaveBeenCalled();
    expect(recordWorkerTaskEventMock).not.toHaveBeenCalled();
  });

  it("still imports a payload without goto urls", async () => {
    const handler = (await import("../[secret].post")).default;

    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(buildPayload())),
    } as never);

    expect(result).toEqual({ ok: true });
    expect(recordMeasuredResultMock).toHaveBeenCalledTimes(1);
  });
});
