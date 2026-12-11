import { beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import overview from "../indexnow.get";
import createKey from "../indexnow/key.post";
import deleteKey from "../indexnow/key.delete";
import verify from "../indexnow/verify.post";
import settings from "../indexnow/settings.patch";
import listLog from "../indexnow/submissions.get";
import submit from "../indexnow/submissions.post";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// Nothing here reaches a network: the two functions that would are replaced.
const outside = vi.hoisted(() => ({
  transport: vi.fn(),
  verifyKeyFile: vi.fn(),
}));
vi.mock("#server/services/indexnow/transport", () => ({
  safeFetchTransport: outside.transport,
}));
vi.mock("#server/services/indexnow/verify", () => ({
  verifyKeyFile: outside.verifyKeyFile,
}));
// The counter lives in Redis and outlasts a test run; here it is a fake.
const limit = vi.hoisted(() => ({ retryAfter: vi.fn() }));
vi.mock("#server/utils/indexnow-rate-limit", () => ({
  indexNowRetryAfterSeconds: limit.retryAfter,
}));
vi.mock("#server/workers/queues", () => ({
  queues: { indexnowAutoSubmit: { add: vi.fn() } },
}));

type Handler = (event: never) => unknown;

describeIntegration("/api/projects/:cuid/indexnow", () => {
  let owner: string;
  let stranger: string;
  const CUID = "indexnow-route-project";

  beforeEach(async () => {
    outside.transport.mockReset();
    outside.transport.mockResolvedValue({ status: 200, failure: null });
    limit.retryAfter.mockReset();
    limit.retryAfter.mockResolvedValue(null);
    outside.verifyKeyFile.mockReset();
    outside.verifyKeyFile.mockResolvedValue({ ok: true });
    await withCleanDb(async () => {
      owner = (await makeUser({ id: "indexnow-route-owner" })).id;
      stranger = (await makeUser({ id: "indexnow-route-stranger" })).id;
      await makeProject({
        userId: owner,
        cuid: CUID,
        rootUrl: "https://example.com",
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

  it("walks the whole way: create the key, confirm the file, send, read the log, delete", async () => {
    const empty = await call<{ configured: boolean }>(overview);
    expect(empty.configured).toBe(false);

    const created = await call<{ key: string; fileName: string }>(createKey, {
      method: "POST",
    });
    expect(created.key).toMatch(/^[a-f0-9]{32}$/);
    expect(created.fileName).toBe(`${created.key}.txt`);

    const verified = await call<{
      hosts: Array<{ verifiedAt: string | null }>;
    }>(verify, { method: "POST" });
    expect(verified.hosts.every((host) => host.verifiedAt)).toBe(true);

    const result = await call<{ sent: number }>(submit, {
      method: "POST",
      body: { source: "pasted", urls: ["https://example.com/a"] },
    });
    expect(result.sent).toBe(1);
    expect(outside.transport).toHaveBeenCalledTimes(1);
    expect(outside.transport.mock.calls[0]?.[1]).toMatchObject({
      host: "example.com",
      key: created.key,
      keyLocation: `https://example.com/${created.key}.txt`,
      urlList: ["https://example.com/a"],
    });

    const log = await call<{ total: number; items: Array<{ source: string }> }>(
      listLog,
      { query: { limit: "10" } },
    );
    expect(log.total).toBe(1);
    expect(log.items[0]?.source).toBe("pasted");

    const changed = await call<{
      settings: { autoSubmit: boolean; autoDailyCap: number };
    }>(settings, {
      method: "PATCH",
      body: { autoSubmit: true, autoDailyCap: 250 },
    });
    expect(changed.settings).toEqual({ autoSubmit: true, autoDailyCap: 250 });

    await call(deleteKey, { method: "DELETE" });
    expect((await call<{ configured: boolean }>(overview)).configured).toBe(
      false,
    );
  });

  it("answers 409 with the reason, and sends nothing, until the key file is confirmed", async () => {
    await call(createKey, { method: "POST" });

    await expect(
      call(submit, {
        method: "POST",
        body: { source: "pasted", urls: ["https://example.com/a"] },
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: "no_verified_host" },
    });
    expect(outside.transport).not.toHaveBeenCalled();
  });

  it("answers 409 for a second key", async () => {
    await call(createKey, { method: "POST" });

    await expect(call(createKey, { method: "POST" })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it("rejects 10,001 URLs with 400 and the limit in the message", async () => {
    await call(createKey, { method: "POST" });
    await call(verify, { method: "POST" });

    await expect(
      call(submit, {
        method: "POST",
        body: {
          source: "pasted",
          urls: Array.from(
            { length: 10_001 },
            (_, i) => `https://example.com/${i}`,
          ),
        },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(outside.transport).not.toHaveBeenCalled();
  });

  it("rejects a URL longer than 2,048 characters, and 10,001 page ids", async () => {
    await call(createKey, { method: "POST" });
    await call(verify, { method: "POST" });

    await expect(
      call(submit, {
        method: "POST",
        body: {
          source: "pasted",
          urls: [`https://example.com/${"a".repeat(2049)}`],
        },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      call(submit, {
        method: "POST",
        body: {
          source: "selection",
          pageIds: Array.from({ length: 10_001 }, (_, i) => i + 1),
        },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(outside.transport).not.toHaveBeenCalled();
  });

  it("answers 429 with Retry-After once the project's allowance is used, for submit and verify", async () => {
    await call(createKey, { method: "POST" });
    limit.retryAfter.mockResolvedValue(120);

    await expect(
      call(submit, {
        method: "POST",
        body: { source: "pasted", urls: ["https://example.com/a"] },
      }),
    ).rejects.toMatchObject({
      statusCode: 429,
      data: { retryAfterSeconds: 120 },
    });
    await expect(call(verify, { method: "POST" })).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(limit.retryAfter).toHaveBeenCalledWith("submit", owner, CUID);
    expect(outside.transport).not.toHaveBeenCalled();
    expect(outside.verifyKeyFile).not.toHaveBeenCalled();
  });

  it("does not count a request for a project that is not the caller's", async () => {
    await mockSession(stranger);

    await expect(
      call(submit, {
        method: "POST",
        body: { source: "pasted", urls: ["https://example.com/a"] },
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(call(verify, { method: "POST" })).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(limit.retryAfter).not.toHaveBeenCalled();
  });

  it.each([
    ["a key", { key: "0123456789abcdef0123456789abcdef" }],
    ["a host", { host: "attacker.example" }],
    ["a key location", { keyLocation: "https://attacker.example/k.txt" }],
    ["a source the server sets", { source: "auto" }],
  ])("refuses a body that names %s", async (_label, extra) => {
    await call(createKey, { method: "POST" });
    await call(verify, { method: "POST" });

    await expect(
      call(submit, {
        method: "POST",
        body: { source: "pasted", urls: ["https://example.com/a"], ...extra },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(outside.transport).not.toHaveBeenCalled();
  });

  it("refuses a daily limit outside 1 to 10,000", async () => {
    await call(createKey, { method: "POST" });

    await expect(
      call(settings, { method: "PATCH", body: { autoDailyCap: 10_001 } }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("is 401 without a session, on every route", async () => {
    await mockSession(null);
    const routes: Array<[Handler, string, unknown?]> = [
      [overview, "GET"],
      [createKey, "POST"],
      [deleteKey, "DELETE"],
      [verify, "POST"],
      [settings, "PATCH", { autoSubmit: true }],
      [listLog, "GET"],
      [submit, "POST", { source: "pasted", urls: ["https://example.com/a"] }],
    ];
    for (const [handler, method, body] of routes) {
      await expect(call(handler, { method, body })).rejects.toMatchObject({
        statusCode: 401,
      });
    }
  });

  it("is 404 on every route for another user's project, even with a bad body", async () => {
    await call(createKey, { method: "POST" });
    await mockSession(stranger);
    const routes: Array<[Handler, string, unknown?]> = [
      [overview, "GET"],
      [createKey, "POST"],
      [deleteKey, "DELETE"],
      [verify, "POST"],
      [settings, "PATCH", { autoSubmit: true }],
      [settings, "PATCH", { nonsense: 1 }],
      [listLog, "GET"],
      [submit, "POST", { source: "pasted", urls: ["https://example.com/a"] }],
      [submit, "POST", { urls: "nonsense" }],
    ];

    for (const [handler, method, body] of routes) {
      await expect(call(handler, { method, body })).rejects.toMatchObject({
        statusCode: 404,
      });
    }
    expect(outside.transport).not.toHaveBeenCalled();
    expect(outside.verifyKeyFile).not.toHaveBeenCalled();
  });
});
