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

function buildVolumePayload() {
  return {
    tasks: [
      {
        id: "v1",
        data: { location_code: 2276, language_code: "de" },
        result: [
          {
            keyword: "seo tool",
            search_volume: 12100,
            monthly_searches: [],
          },
        ],
      },
    ],
  };
}

describe("POST /api/serp/postback/[secret] volume", () => {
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

  it("upserts keyword_search_volume rows from a volume postback", async () => {
    const handler = (await import("../[secret].post")).default;

    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(buildVolumePayload())),
    } as never);

    // RE-RECORDED (spec 3.3): the response gained `skipped`.
    expect(result).toEqual({
      ok: true,
      kind: "volume",
      rows: 1,
      upserted: 1,
      skipped: 0,
    });

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertValuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        normalizedKeyword: "seo tool",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 12100,
      }),
    );
    expect(insertOnConflictMock).toHaveBeenCalledTimes(1);
  });

  it("records a search-volume-fetch audit event", async () => {
    const handler = (await import("../[secret].post")).default;

    await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(buildVolumePayload())),
    } as never);

    expect(recordWorkerTaskEventMock).toHaveBeenCalledTimes(1);
    expect(recordWorkerTaskEventMock).toHaveBeenCalledWith({
      source: "api",
      eventType: "completed",
      taskName: "search-volume-fetch",
      status: "success",
      summary: { rows: 1, upserted: 1, skipped: 0 },
    });
  });

  it("does not touch the SERP path (no serpRankings update call)", async () => {
    const handler = (await import("../[secret].post")).default;

    await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(buildVolumePayload())),
    } as never);

    expect(updateMock).not.toHaveBeenCalled();
    expect(publishProjectEventMock).not.toHaveBeenCalled();
  });

  it("skips rows with missing location/language and reports upserted: 0", async () => {
    const handler = (await import("../[secret].post")).default;

    const payload = {
      tasks: [
        {
          id: "v1",
          result: [
            { keyword: "seo tool", search_volume: 12100, monthly_searches: [] },
          ],
        },
      ],
    };

    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: Buffer.from(JSON.stringify(payload)),
    } as never);

    expect(insertMock).not.toHaveBeenCalled();

    expect(recordWorkerTaskEventMock).toHaveBeenCalledTimes(1);
    // RE-RECORDED (spec 3.3), and this is the finding itself: a payload whose
    // every row was unusable used to record `status: "success"`. Nothing was
    // written, nothing was wrong as far as any dashboard could tell, and the
    // rows were dropped with a console.warn. It is a failure now, and the
    // count of dropped rows is on the event.
    expect(recordWorkerTaskEventMock).toHaveBeenCalledWith({
      source: "api",
      eventType: "completed",
      taskName: "search-volume-fetch",
      status: "failure",
      summary: { rows: 1, upserted: 0, skipped: 1 },
    });

    expect(result).toEqual({
      ok: true,
      kind: "volume",
      rows: 1,
      upserted: 0,
      skipped: 1,
    });
  });
});
