import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: {
    insert: vi.fn(),
    update: vi.fn(),
    select: vi.fn(),
  },
  recordWorkerTaskEvent: vi.fn(async () => true),
  publishProjectEvent: vi.fn(async () => undefined),
  createSerpMeasurementCompleteEvent: vi.fn((serpKeywordId, date) => ({
    type: "serp-measurement-complete",
    serpKeywordId,
    date,
  })),
  storageSetItem: vi.fn(async () => undefined),
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
vi.mock("#server/utils/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/utils/events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
  createSerpMeasurementCompleteEvent: mocks.createSerpMeasurementCompleteEvent,
}));
vi.stubGlobal("useStorage", () => ({ setItem: mocks.storageSetItem }));

function insertChain() {
  const chain: Record<string, unknown> = {};
  chain.values = vi.fn(() => chain);
  chain.onConflictDoUpdate = vi.fn(async () => undefined);
  return chain;
}

function updateChain() {
  const chain: Record<string, unknown> = {};
  chain.set = vi.fn(() => chain);
  chain.where = vi.fn(async () => undefined);
  return chain;
}

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

function buildSerpPayload(overrides: { tag?: string } = {}) {
  return {
    tasks: [
      {
        id: "task-123",
        tag: overrides.tag ?? "run-abc:42",
        cost: 0.006,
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

describe("importSerpResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
    mocks.db.update.mockReturnValue(updateChain());
    mocks.db.select.mockReturnValue(selectChain([]));
  });

  it("upserts serp_rankings, updates last_measured_at, and marks the serp_task_log row retrieved", async () => {
    const { importSerpResult } = await import("../serp-import");

    const result = await importSerpResult(buildSerpPayload(), "{}");

    expect(result).toEqual({ ok: true });
    // insert called for serp_rankings, update called for serp_keywords AND serp_task_log
    expect(mocks.db.insert).toHaveBeenCalledTimes(1);
    expect(mocks.db.update).toHaveBeenCalledTimes(2);
  });

  it("returns unresolved-tag and does not write anything for an unparseable tag", async () => {
    const { importSerpResult } = await import("../serp-import");

    const result = await importSerpResult(
      buildSerpPayload({ tag: "run-abc:not-a-number" }),
      "{}",
    );

    expect(result).toEqual({ ok: false, reason: "unresolved-tag" });
    expect(mocks.db.insert).not.toHaveBeenCalled();
    expect(mocks.db.update).not.toHaveBeenCalled();
  });
});

describe("importVolumeResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
  });

  it("upserts keyword_search_volume rows and reports counts", async () => {
    const { importVolumeResult } = await import("../serp-import");

    const payload = {
      tasks: [
        {
          id: "vol-task",
          data: { location_code: 2276, language_code: "de" },
          result: [
            {
              keyword: "seo tool",
              search_volume: 100,
            },
          ],
        },
      ],
    };

    const result = await importVolumeResult(payload);

    expect(result).toEqual({ rows: 1, upserted: 1 });
    expect(mocks.db.insert).toHaveBeenCalledTimes(1);
  });
});
