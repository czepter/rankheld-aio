import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  createFakeBingTransport,
  type FakeBingTransport,
} from "#server/test/bing-fake-transport";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeBingConnection,
  makeBingSite,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import quota from "../quota.get";
import listLog from "../submissions.get";
import submit from "../submissions.post";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// Nothing here reaches Bing: the service gets a fake transport.
const outside = vi.hoisted(() => ({ transport: null as unknown }));
vi.mock("#server/services/bing/token", () => ({
  createBingTransportForConnection: async () => outside.transport,
}));
const limit = vi.hoisted(() => ({ retryAfter: vi.fn() }));
vi.mock("#server/utils/bing-rate-limit", () => ({
  bingSubmitRetryAfterSeconds: limit.retryAfter,
}));

type Handler = (event: never) => unknown;

describeIntegration("/api/projects/:cuid/bing submissions", () => {
  let owner: string;
  let stranger: string;
  let transport: FakeBingTransport;
  const CUID = "bing-submit-route-project";

  beforeAll(() => {
    vi.stubEnv("BING_CLIENT_ID", "test-bing-client");
    vi.stubEnv("BING_CLIENT_SECRET", "test-bing-secret");
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    transport = createFakeBingTransport({
      quota: { dailyQuota: 50, monthlyQuota: null },
    });
    outside.transport = transport;
    limit.retryAfter.mockReset();
    limit.retryAfter.mockResolvedValue(null);
    await withCleanDb(async () => {
      owner = (await makeUser({ id: "bing-submit-route-owner" })).id;
      stranger = (await makeUser({ id: "bing-submit-route-stranger" })).id;
      const project = await makeProject({
        userId: owner,
        cuid: CUID,
        rootUrl: "https://example.com",
      });
      const connection = await makeBingConnection({ userId: owner });
      await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection.id,
        siteUrl: "https://example.com/",
      });
    });
    await mockSession(owner);
  });

  const call = <T = unknown>(
    handler: Handler,
    options: {
      method?: string;
      body?: unknown;
      query?: Record<string, string>;
    } = {},
    cuid = CUID,
  ) =>
    callEndpoint<T>(handler as never, {
      params: { cuid },
      ...options,
    });

  it("answers 401 without a session", async () => {
    await mockSession(null);
    for (const handler of [quota, listLog, submit]) {
      await expect(call(handler as Handler)).rejects.toMatchObject({
        statusCode: 401,
      });
    }
  });

  it("answers 404 for a project that is not the caller's, whatever the body says", async () => {
    await mockSession(stranger);
    await expect(call(quota as Handler)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(call(listLog as Handler)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(
      call(submit as Handler, { method: "POST", body: { nonsense: true } }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(transport.submitted).toEqual([]);
  });

  it("validates the body and the query with 400", async () => {
    for (const body of [
      {},
      { urls: [] },
      { urls: ["https://example.com/a"], extra: 1 },
      {
        urls: Array.from({ length: 501 }, (_, i) => `https://example.com/${i}`),
      },
      { urls: [`https://example.com/${"a".repeat(2049)}`] },
    ]) {
      await expect(
        call(submit as Handler, { method: "POST", body }),
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(
      call(listLog as Handler, { query: { limit: "0" } }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(transport.submitted).toEqual([]);
  });

  it("walks the whole way: quota, preview, send, log", async () => {
    const before = await call<{ remaining: number }>(quota as Handler);
    expect(before.remaining).toBe(50);

    const preview = await call<{ accepted: string[]; skippedCount: number }>(
      submit as Handler,
      {
        method: "POST",
        body: {
          urls: ["https://example.com/a", "https://elsewhere.test/b"],
          preview: true,
        },
      },
    );
    expect(preview.accepted).toEqual(["https://example.com/a"]);
    expect(preview.skippedCount).toBe(1);
    expect(transport.submitted).toEqual([]);

    const sent = await call<{ sent: number }>(submit as Handler, {
      method: "POST",
      body: { urls: ["https://example.com/a", "https://example.com/b"] },
    });
    expect(sent.sent).toBe(2);
    expect(transport.submitted).toEqual([
      {
        siteUrl: "https://example.com/",
        urls: ["https://example.com/a", "https://example.com/b"],
      },
    ]);

    const log = await call<{
      total: number;
      items: Array<{ source: string; urlCount: number }>;
    }>(listLog as Handler);
    expect(log.total).toBe(1);
    expect(log.items[0]).toMatchObject({ source: "ui", urlCount: 2 });
  });

  it("answers 409 with the remaining quota when the batch is too big", async () => {
    transport.data.quota = { dailyQuota: 1, monthlyQuota: null };
    await expect(
      call(submit as Handler, {
        method: "POST",
        body: { urls: ["https://example.com/a", "https://example.com/b"] },
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: { remaining: 1 },
    });
    expect(transport.submitted).toEqual([]);
  });

  it("answers 429 with a wait, and sends nothing, over the hourly limit", async () => {
    limit.retryAfter.mockResolvedValue(120);
    await expect(
      call(submit as Handler, {
        method: "POST",
        body: { urls: ["https://example.com/a"] },
      }),
    ).rejects.toMatchObject({ statusCode: 429 });
    expect(transport.submitted).toEqual([]);
  });
});
