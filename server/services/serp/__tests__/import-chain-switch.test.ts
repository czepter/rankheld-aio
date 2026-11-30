import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  recordChainQueryResult: vi.fn(async () => undefined),
  findByProviderTaskId: vi.fn(async (): Promise<unknown> => null),
  recordMeasuredResult: vi.fn(async () => undefined),
  recordFailedResult: vi.fn(async () => undefined),
  findByUnitDate: vi.fn(async () => null),
  shouldRecheckMiss: vi.fn(async () => false),
  planRetry: vi.fn(async (_id: number, previous: number) => previous),
  recordTaskFailure: vi.fn(async () => undefined),
  announceMeasurement: vi.fn(async () => undefined),
  storageSetItem: vi.fn(async () => undefined),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({ setItem: mocks.storageSetItem }),
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: vi.fn(async () => true),
}));
// Untagged payloads here are Rankheld's own tasks, so they are logged.
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  existsByProviderTaskId: vi.fn(async () => true),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByUnit: vi.fn(async () => ({ id: 42 })),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  recordMeasuredResult: mocks.recordMeasuredResult,
  recordFailedResult: mocks.recordFailedResult,
  findByUnitDate: mocks.findByUnitDate,
}));
vi.mock("#server/repositories/serp-measurement-query.repo", () => ({
  findByProviderTaskId: mocks.findByProviderTaskId,
}));
vi.mock("#server/services/serp/measure-chain", () => ({
  recordChainQueryResult: mocks.recordChainQueryResult,
}));
vi.mock("#server/services/serp/miss-recheck", () => ({
  shouldRecheckMiss: mocks.shouldRecheckMiss,
}));
vi.mock("#server/services/serp/measurement", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#server/services/serp/measurement")>();
  return {
    ...actual,
    resolveStartedAt: async (_id: string | null, fallback: Date) => fallback,
    planRetry: mocks.planRetry,
    recordTaskFailure: mocks.recordTaskFailure,
    announceMeasurement: mocks.announceMeasurement,
  };
});
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  return {
    ...actual,
    DataForSeoSerpProvider: vi.fn(),
  };
});

function payload(
  overrides: {
    tag?: string;
    dataTag?: string;
    statusCode?: number;
    statusMessage?: string;
    items?: unknown[];
  } = {},
) {
  return {
    tasks: [
      {
        id: "task-9",
        ...(overrides.tag === undefined ? {} : { tag: overrides.tag }),
        status_code: overrides.statusCode ?? 20000,
        status_message: overrides.statusMessage ?? "Ok.",
        cost: 0.002,
        data: {
          keyword: "seo tool",
          location_code: 2276,
          language_code: "de",
          depth: 20,
          ...(overrides.dataTag === undefined
            ? {}
            : { tag: overrides.dataTag }),
        },
        result: [
          {
            datetime: "2026-11-10 04:30:00 +00:00",
            items: overrides.items ?? [
              {
                type: "organic",
                rank_group: 1,
                url: "https://own.example/",
                domain: "own.example",
                title: "Own",
              },
            ],
          },
        ],
      },
    ],
  };
}

const importing = async (body: unknown) => {
  const { importSerpResult } = await import("../import");
  return importSerpResult(body, JSON.stringify(body));
};

function expectSinglePathUntouched() {
  expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
  expect(mocks.recordFailedResult).not.toHaveBeenCalled();
  expect(mocks.recordTaskFailure).not.toHaveBeenCalled();
  expect(mocks.announceMeasurement).not.toHaveBeenCalled();
  expect(mocks.findByUnitDate).not.toHaveBeenCalled();
  expect(mocks.planRetry).not.toHaveBeenCalled();
  expect(mocks.shouldRecheckMiss).not.toHaveBeenCalled();
}

describe("importSerpResult chain switch", () => {
  beforeEach(() => vi.clearAllMocks());

  it("routes a tagged result to the chain and writes no day measurement", async () => {
    const result = await importing(payload({ tag: "run:42:mq7" }));

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(mocks.recordChainQueryResult).toHaveBeenCalledWith(
      expect.objectContaining({
        queryId: 7,
        providerTaskId: "task-9",
        delivered: expect.objectContaining({
          serpKeywordId: 42,
          cost: 0.002,
          crawledAt: new Date("2026-11-10T04:30:00Z"),
          measurement: expect.objectContaining({ status: "ok" }),
          ranking: expect.objectContaining({ providerTaskId: "task-9" }),
        }),
      }),
    );
    expectSinglePathUntouched();
  });

  it("reads the tag from the echoed request as well", async () => {
    await importing(payload({ dataTag: "run:42:mq8" }));

    expect(mocks.recordChainQueryResult).toHaveBeenCalledWith(
      expect.objectContaining({ queryId: 8 }),
    );
    expectSinglePathUntouched();
  });

  it("without a tag, the task id still finds a chain query", async () => {
    mocks.findByProviderTaskId.mockResolvedValue({ id: 11 });
    // no tag anywhere: the unit comes from the echoed request
    await importing(payload());

    expect(mocks.findByProviderTaskId).toHaveBeenCalledWith("task-9");
    expect(mocks.recordChainQueryResult).toHaveBeenCalledWith(
      expect.objectContaining({ queryId: 11 }),
    );
    expectSinglePathUntouched();
  });

  it("never looks a plain tag up in the chain tables", async () => {
    await importing(payload({ tag: "run:42" }));

    expect(mocks.findByProviderTaskId).not.toHaveBeenCalled();
    expect(mocks.recordChainQueryResult).not.toHaveBeenCalled();
    expect(mocks.recordMeasuredResult).toHaveBeenCalledTimes(1);
  });

  it("does not plan a retry or a recheck for a chain query with an empty result", async () => {
    await importing(payload({ tag: "run:42:mq7", items: [] }));

    expect(mocks.recordChainQueryResult).toHaveBeenCalledWith(
      expect.objectContaining({
        delivered: expect.objectContaining({ ranking: null }),
      }),
    );
    expectSinglePathUntouched();
  });

  it("records a terminal provider error on the chain query", async () => {
    const result = await importing(
      payload({
        tag: "run:42:mq7",
        statusCode: 40501,
        statusMessage: "Invalid Field",
      }),
    );

    expect(result).toMatchObject({ ok: false, reason: "not-ready" });
    expect(mocks.recordChainQueryResult).toHaveBeenCalledWith({
      queryId: 7,
      providerTaskId: "task-9",
      terminalFailure: {
        depthRequested: 20,
        statusCode: 40501,
        statusMessage: "Invalid Field",
      },
    });
    expectSinglePathUntouched();
  });

  it("an in-flight status has no effect on the chain", async () => {
    await importing(
      payload({
        tag: "run:42:mq7",
        statusCode: 40602,
        statusMessage: "Task In Queue.",
      }),
    );

    expect(mocks.recordChainQueryResult).not.toHaveBeenCalled();
    expectSinglePathUntouched();
  });
});
