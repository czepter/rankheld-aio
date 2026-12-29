import { PassThrough } from "node:stream";
import { gzipSync } from "node:zlib";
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

  it("compares postback secrets in constant time across equal and differing lengths", async () => {
    const mod = await import("../[secret].post");
    expect(mod.verifyPostbackSecret("test-secret", "test-secret")).toBe(true);
    expect(mod.verifyPostbackSecret("test-secreX", "test-secret")).toBe(false);
    expect(mod.verifyPostbackSecret("short", "test-secret")).toBe(false);
    expect(mod.verifyPostbackSecret("", "test-secret")).toBe(false);
    expect(mod.verifyPostbackSecret("test-secret", "")).toBe(false);
    expect(mod.verifyPostbackSecret(undefined, "test-secret")).toBe(false);
  });

  it("accepts a valid gzip-compressed postback within the size limit", async () => {
    const handler = (await import("../[secret].post")).default;
    const compressed = gzipSync(
      Buffer.from(JSON.stringify(previewPayload("rhpv|abc123|2"))),
    );
    const result = await handler({
      params: { secret: "test-secret" },
      rawBody: compressed,
    } as never);

    expect(result).toEqual({ ok: true, kind: "serp-preview", queued: true });
  });

  it("rejects a gzip bomb exceeding the decompressed size limit with 413", async () => {
    const mod = await import("../[secret].post");
    const handler = mod.default;
    // 17 MiB of zeros compresses to ~17 KiB, exercising maxOutputLength.
    const bomb = gzipSync(Buffer.alloc(17 * 1024 * 1024, 0x61));
    expect(bomb.length).toBeLessThan(100 * 1024);

    await expect(
      handler({
        params: { secret: "test-secret" },
        rawBody: bomb,
      } as never),
    ).rejects.toMatchObject({ statusCode: 413 });
    expect(mocks.importSerpResult).not.toHaveBeenCalled();
  });

  it("rejects an oversized uncompressed body with 413", async () => {
    const handler = (await import("../[secret].post")).default;
    const huge = Buffer.alloc(17 * 1024 * 1024, 0x7b);

    await expect(
      handler({
        params: { secret: "test-secret" },
        rawBody: huge,
      } as never),
    ).rejects.toMatchObject({ statusCode: 413 });
  });

  it("aborts a chunked postback stream without Content-Length exceeding 16 MiB with 413", async () => {
    const handler = (await import("../[secret].post")).default;
    const stream = new PassThrough();
    const req = Object.assign(stream, {
      headers: { "transfer-encoding": "chunked" },
    });

    const pending = handler({
      params: { secret: "test-secret" },
      node: { req },
    } as never);

    // Push 1 MiB chunks until past 16 MiB; stream must be destroyed early.
    const oneMiB = Buffer.alloc(1024 * 1024, 0x7b);
    for (let i = 0; i < 18; i++) {
      if (!stream.destroyed) {
        stream.write(oneMiB);
      }
    }
    if (!stream.destroyed) stream.end();

    await expect(pending).rejects.toMatchObject({ statusCode: 413 });
    expect(stream.destroyed).toBe(true);
    expect(mocks.importSerpResult).not.toHaveBeenCalled();
  });
});
