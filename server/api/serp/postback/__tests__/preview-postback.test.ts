import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  acceptPreviewPostback: vi.fn(async (_id: string | null) => ({
    queued: true,
  })),
  importSerpResult: vi.fn(async () => ({ ok: true })),
  importVolumeResult: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("h3", () => ({
  defineEventHandler: (handler: unknown) => handler,
  getRouterParam: (event: { params: Record<string, string> }, key: string) =>
    event.params[key],
  readRawBody: async (event: { rawBody: unknown }) => event.rawBody,
}));
vi.mock("#server/services/research/serp-preview", () => ({
  acceptPreviewPostback: mocks.acceptPreviewPostback,
}));
vi.mock("#server/services/serp/import", () => ({
  importSerpResult: mocks.importSerpResult,
  importVolumeResult: mocks.importVolumeResult,
}));

// `createError` is a Nitro auto-import in the route, not an h3 import.
vi.stubGlobal("createError", (input: { statusCode: number }) =>
  Object.assign(new Error("http error"), input),
);

function previewPayload(tag: string, id = "pv-task-1") {
  return {
    tasks: [{ id, status_code: 20000, data: { tag }, result: [] }],
  };
}

async function post(payload: unknown) {
  const handler = (await import("../[secret].post")).default;
  return handler({
    params: { secret: "test-secret" },
    rawBody: Buffer.from(JSON.stringify(payload)),
  } as never);
}

describe("POST /api/serp/postback/[secret] with a preview tag", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATAFORSEO_POSTBACK_SECRET = "test-secret";
  });

  it("hands the task id to the preview queue and never to the measurement import", async () => {
    const result = await post(previewPayload("rhpv|abc123|2"));

    expect(result).toEqual({ ok: true, kind: "serp-preview", queued: true });
    expect(mocks.acceptPreviewPostback).toHaveBeenCalledWith("pv-task-1");
    expect(mocks.importSerpResult).not.toHaveBeenCalled();
    expect(mocks.importVolumeResult).not.toHaveBeenCalled();
  });

  it("still sends a tracked-ranking payload to the measurement import", async () => {
    const result = await post(previewPayload("12:3", "tracked-1"));

    expect(result).toEqual({ ok: true });
    expect(mocks.importSerpResult).toHaveBeenCalledTimes(1);
    expect(mocks.acceptPreviewPostback).not.toHaveBeenCalled();
  });

  it("refuses a wrong secret before anything is read", async () => {
    const handler = (await import("../[secret].post")).default;
    await expect(
      handler({
        params: { secret: "wrong" },
        rawBody: Buffer.from("{}"),
      } as never),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.acceptPreviewPostback).not.toHaveBeenCalled();
  });
});
