import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The provider account is shared with other tools: only tasks Rankheld posted
 * may be imported. Every collaborator that writes, calls the provider or looks
 * a unit up is a spy here, so "left alone" can be asserted as a whole.
 */
const mocks = vi.hoisted(() => ({
  existsByProviderTaskId: vi.fn(async (_id: string) => false),
  findByUnit: vi.fn(async () => ({ id: 42 })),
  findByProviderTaskId: vi.fn(async (): Promise<unknown> => null),
  recordChainQueryResult: vi.fn(async () => undefined),
  recordMeasuredResult: vi.fn(async () => undefined),
  recordFailedResult: vi.fn(async () => undefined),
  findByUnitDate: vi.fn(async () => null),
  shouldRecheckMiss: vi.fn(async () => false),
  planRetry: vi.fn(async (_id: number, previous: number) => previous),
  recordTaskFailure: vi.fn(async () => undefined),
  announceMeasurement: vi.fn(async () => undefined),
  recordWorkerTaskEvent: vi.fn(async () => true),
  publishProjectEvent: vi.fn(async () => undefined),
  storageSetItem: vi.fn(async () => undefined),
  resolveGotoUrls: vi.fn(async () => new Map<string, string>()),
  logInfo: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: mocks.logInfo,
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));
vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({ setItem: mocks.storageSetItem }),
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
  createSerpMeasurementCompleteEvent: vi.fn(),
  createSerpMeasurementPartialEvent: vi.fn(),
  createSerpMeasurementFailedEvent: vi.fn(),
}));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  existsByProviderTaskId: mocks.existsByProviderTaskId,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByUnit: mocks.findByUnit,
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
    DataForSeoSerpProvider: vi.fn(function () {
      return { resolveGotoUrls: mocks.resolveGotoUrls };
    }),
  };
});

const { importSerpResult, isRankheldOwnedTask } = await import("../import");

const FOREIGN_TAG = "babybauchshooting jena|DE|2026-11-29";
const GOTO = "https://google.com/goto?url=https%3A%2F%2Fexample.com%2Fseo";

/** The request echo always matches a unit: that must not admit a task. */
function payload(
  overrides: {
    id?: unknown;
    tag?: unknown;
    dataTag?: unknown;
    statusCode?: number;
    url?: string;
  } = {},
) {
  return {
    tasks: [
      {
        ...("id" in overrides
          ? overrides.id === undefined
            ? {}
            : { id: overrides.id }
          : { id: "task-9" }),
        ...(overrides.tag === undefined ? {} : { tag: overrides.tag }),
        status_code: overrides.statusCode ?? 20000,
        status_message: "Message.",
        data: {
          keyword: "babybauchshooting jena",
          location_code: 2276,
          language_code: "de",
          device: "desktop",
          depth: 20,
          ...(overrides.dataTag === undefined
            ? {}
            : { tag: overrides.dataTag }),
        },
        result: [
          {
            datetime: "2026-11-29 04:30:00 +00:00",
            items: [
              {
                type: "organic",
                rank_group: 1,
                url: overrides.url ?? "https://other.example/",
                domain: "other.example",
                title: "Other",
              },
            ],
          },
        ],
      },
    ],
  };
}

const importing = (body: unknown) =>
  importSerpResult(body, JSON.stringify(body));

function expectNothingTouched() {
  for (const spy of [
    mocks.storageSetItem,
    mocks.recordMeasuredResult,
    mocks.recordFailedResult,
    mocks.recordChainQueryResult,
    mocks.recordTaskFailure,
    mocks.planRetry,
    mocks.shouldRecheckMiss,
    mocks.announceMeasurement,
    mocks.recordWorkerTaskEvent,
    mocks.publishProjectEvent,
    mocks.resolveGotoUrls,
    mocks.findByUnit,
    mocks.findByUnitDate,
    mocks.findByProviderTaskId,
  ]) {
    expect(spy).not.toHaveBeenCalled();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.existsByProviderTaskId.mockResolvedValue(false);
});

describe("importSerpResult leaves foreign tasks alone", () => {
  it.each([
    ["in task.tag", { tag: FOREIGN_TAG }],
    ["only in data.tag", { dataTag: FOREIGN_TAG }],
    ["with an error status", { tag: FOREIGN_TAG, statusCode: 50000 }],
    ["with an in-flight status", { tag: FOREIGN_TAG, statusCode: 40602 }],
    [
      "with a chain suffix and an error status",
      { tag: "a|b:1:mq7", statusCode: 40501 },
    ],
    ["with a chain suffix and a result", { tag: "a|b:1:mq7" }],
    ["with goto links", { tag: FOREIGN_TAG, url: GOTO }],
    ["with an empty tag", { tag: "" }],
  ])("%s", async (_name, overrides) => {
    const result = await importing(payload(overrides));

    expect(result).toEqual({ ok: false, reason: "foreign-task" });
    expect(mocks.existsByProviderTaskId).toHaveBeenCalledWith("task-9");
    expectNothingTouched();
  });

  it.each([
    ["no tag and no id", { id: undefined }],
    ["an empty id", { id: "" }],
    ["a non-string tag and id", { id: 7, tag: 12, dataTag: { a: 1 } }],
  ])("does not look up a task with %s", async (_name, overrides) => {
    const result = await importing(payload(overrides));

    expect(result).toEqual({ ok: false, reason: "foreign-task" });
    expect(mocks.existsByProviderTaskId).not.toHaveBeenCalled();
    expectNothingTouched();
  });

  it("reports foreign-task before unresolved-tag", async () => {
    await expect(importing({ tasks: [] })).resolves.toEqual({
      ok: false,
      reason: "foreign-task",
    });
  });

  it("logs the task id and the tag, without keyword or payload", async () => {
    await importing(payload({ dataTag: "other-tool" }));

    expect(mocks.logInfo).toHaveBeenCalledTimes(1);
    expect(mocks.logInfo).toHaveBeenCalledWith(
      { providerTaskId: "task-9", tag: "other-tool" },
      expect.any(String),
    );
  });

  it("imports nothing when the task-log lookup fails", async () => {
    mocks.existsByProviderTaskId.mockRejectedValueOnce(new Error("db down"));

    await expect(
      importing(payload({ tag: FOREIGN_TAG, statusCode: 50000 })),
    ).rejects.toThrow("db down");
    expectNothingTouched();
  });
});

describe("importSerpResult admits Rankheld tasks", () => {
  it.each([
    ["a foreign tag", { tag: FOREIGN_TAG }],
    ["no tag", {}],
  ])(
    "imports a logged task with %s through the request echo",
    async (_name, overrides) => {
      mocks.existsByProviderTaskId.mockResolvedValue(true);

      const result = await importing(payload(overrides));

      expect(result).toEqual({ ok: true, serpKeywordId: 42 });
      expect(mocks.findByUnit).toHaveBeenCalledTimes(1);
      expect(mocks.recordMeasuredResult).toHaveBeenCalledTimes(1);
    },
  );

  it("books a logged task's error status as a failure", async () => {
    mocks.existsByProviderTaskId.mockResolvedValue(true);

    const result = await importing(
      payload({ tag: FOREIGN_TAG, statusCode: 50000 }),
    );

    expect(result).toMatchObject({ ok: false, reason: "not-ready" });
    expect(mocks.recordTaskFailure).toHaveBeenCalledWith(
      expect.objectContaining({ serpKeywordId: 42, providerTaskId: "task-9" }),
    );
  });

  it("imports a Rankheld tag without asking the task log", async () => {
    const result = await importing(payload({ tag: "run-abc:7" }));

    expect(result).toEqual({ ok: true, serpKeywordId: 7 });
    expect(mocks.existsByProviderTaskId).not.toHaveBeenCalled();
  });

  it("imports a Rankheld tag even without a task id", async () => {
    const result = await importing(
      payload({ id: undefined, tag: "run-abc:7" }),
    );

    expect(result).toEqual({ ok: true, serpKeywordId: 7 });
    expect(mocks.existsByProviderTaskId).not.toHaveBeenCalled();
  });

  it("takes the unit from a tag that is only in data.tag", async () => {
    const result = await importing(payload({ dataTag: "run-abc:7" }));

    expect(result).toEqual({ ok: true, serpKeywordId: 7 });
    expect(mocks.findByUnit).not.toHaveBeenCalled();
    expect(mocks.existsByProviderTaskId).not.toHaveBeenCalled();
  });

  it("lets task.tag win over data.tag", async () => {
    await expect(
      isRankheldOwnedTask(payload({ tag: FOREIGN_TAG, dataTag: "run-abc:7" })),
    ).resolves.toBe(false);
  });
});
