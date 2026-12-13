import { beforeEach, describe, expect, it, vi } from "vitest";
import { isRankheldSerpTag } from "~~/shared/utils/serp-task-tag";
import { importSerpResult } from "../import";

/**
 * A result page preview task is not a measurement (RANKH-51). Every
 * collaborator that writes or looks a unit up is a spy: "writes nothing" is
 * asserted on all of them at once.
 */
const mocks = vi.hoisted(() => ({
  existsByProviderTaskId: vi.fn(async (_id: string) => true),
  findByUnit: vi.fn(async () => ({ id: 42 })),
  recordMeasuredResult: vi.fn(async () => undefined),
  recordFailedResult: vi.fn(async () => undefined),
  findByUnitDate: vi.fn(async () => null),
  recordTaskFailure: vi.fn(async () => undefined),
  announceMeasurement: vi.fn(async () => undefined),
  recordWorkerTaskEvent: vi.fn(async () => true),
  publishProjectEvent: vi.fn(async () => undefined),
  storageSetItem: vi.fn(async () => undefined),
  resolveGotoUrls: vi.fn(async () => new Map<string, string>()),
}));

// Own positions are stored with the ranking; their computation is covered in
// own-positions.test.ts and the write-path itests.
vi.mock("#server/services/serp/own-positions", () => ({
  ownPositionRowsForRanking: async () => [],
}));
vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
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
vi.mock("#server/repositories/serp-day-withheld.repo", () => ({
  copyToDate: vi.fn(async () => undefined),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByUnit: mocks.findByUnit,
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  recordMeasuredResult: mocks.recordMeasuredResult,
  recordFailedResult: mocks.recordFailedResult,
  findByUnitDate: mocks.findByUnitDate,
}));
vi.mock("#server/services/serp/miss-recheck", () => ({
  shouldRecheckMiss: vi.fn(async () => false),
}));
vi.mock("#server/services/serp/measurement", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#server/services/serp/measurement")>();
  return {
    ...actual,
    resolveStartedAt: async (_id: string | null, fallback: Date) => fallback,
    planRetry: vi.fn(async (_id: number, previous: number) => previous),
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

function previewPayload(tag: string, status = 20000) {
  return {
    tasks: [
      {
        id: "task-pv-1",
        status_code: status,
        tag,
        data: { keyword: "hochzeit", location_code: 2276, language_code: "de" },
        result: [
          {
            items: [
              {
                type: "organic",
                rank_group: 1,
                url: "https://example.de/",
                domain: "example.de",
                title: "Example",
              },
            ],
          },
        ],
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("importSerpResult and a preview task", () => {
  it("returns preview-task and writes nothing, even for a task id that is in serp_task_log", async () => {
    // The worst case the lock is for: a later change logged a preview id.
    mocks.existsByProviderTaskId.mockResolvedValue(true);
    const payload = previewPayload("rhpv|abc123|1");

    const result = await importSerpResult(payload, JSON.stringify(payload));

    expect(result).toEqual({ ok: false, reason: "preview-task" });
    expect(mocks.existsByProviderTaskId).not.toHaveBeenCalled();
    expect(mocks.findByUnit).not.toHaveBeenCalled();
    expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
    expect(mocks.recordFailedResult).not.toHaveBeenCalled();
    expect(mocks.recordTaskFailure).not.toHaveBeenCalled();
    expect(mocks.announceMeasurement).not.toHaveBeenCalled();
    expect(mocks.storageSetItem).not.toHaveBeenCalled();
    expect(mocks.publishProjectEvent).not.toHaveBeenCalled();
    expect(mocks.resolveGotoUrls).not.toHaveBeenCalled();
  });

  it("returns preview-task for a failed preview task too, with no failure record", async () => {
    const payload = previewPayload("rhpv|abc123|2", 40501);
    const result = await importSerpResult(payload, JSON.stringify(payload));
    expect(result).toEqual({ ok: false, reason: "preview-task" });
    expect(mocks.recordTaskFailure).not.toHaveBeenCalled();
  });

  it("isRankheldSerpTag refuses the preview tag", () => {
    expect(isRankheldSerpTag("rhpv|abc|1")).toBe(false);
  });
});
