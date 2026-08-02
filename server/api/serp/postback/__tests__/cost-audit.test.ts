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

vi.mock("#server/db", () => ({ db: dbMock }));
vi.mock("~~/server/db", () => ({ db: dbMock }));

vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: recordWorkerTaskEventMock,
}));

vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: publishProjectEventMock,
  createSerpMeasurementCompleteEvent: createSerpMeasurementCompleteEventMock,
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

function buildPayload(overrides: { cost?: number; tag?: string } = {}) {
  return {
    tasks: [
      {
        id: "task-123",
        tag: overrides.tag ?? "run-abc:42",
        cost: overrides.cost ?? 0.006,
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
      },
    });
  });

  it("writes the audit event after the serpRankings upsert and serpKeywords update", async () => {
    const handler = (await import("../[secret].post")).default;
    const callOrder: string[] = [];

    insertMock.mockImplementation(() => {
      callOrder.push("insert");
      return { values: insertValuesMock };
    });
    updateMock.mockImplementation(() => {
      callOrder.push("update");
      return { set: updateSetMock };
    });
    recordWorkerTaskEventMock.mockImplementation(async () => {
      callOrder.push("audit");
      return true;
    });

    await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(buildPayload())),
    } as never);

    // Two updates: serpKeywords.lastMeasuredAt, then serpTaskLog.retrievedAt
    // (Task 3 adds the serp_task_log write so the reconcile sweep can tell
    // this task was already delivered via postback).
    expect(callOrder).toEqual(["insert", "update", "update", "audit"]);
  });

  it("does not record an audit event for an unresolved tag", async () => {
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
