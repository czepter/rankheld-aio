import { Readable } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { Connect } from "#server/infra/outbound/pinned-request";
import { createSafeFetch } from "#server/infra/outbound/safe-fetch";

import { AnalyticsClientError } from "../providers/errors";
import {
  __setAnalyticsTransportForTests,
  ANALYTICS_HTTP_MAX_BYTES,
  createAnalyticsHttp,
} from "../providers/http";

vi.mock("#server/utils/rate-limiter", () => ({ getRateLimiter: vi.fn() }));

const TOKEN = "marker-token-7f3a9c";

/** The real `safeFetch`, with the connection and DNS replaced. */
function serve(
  answer: (url: URL) => {
    status?: number;
    headers?: Record<string, string>;
    body?: string | Buffer;
  },
  address = "93.184.216.34",
) {
  const connect = vi.fn<Connect>(async (url) => {
    const { status = 200, headers, body = "{}" } = answer(url);
    return {
      status,
      headers: new Headers(headers),
      body: Readable.from([Buffer.from(body)]),
    };
  });
  __setAnalyticsTransportForTests({
    fetch: createSafeFetch({ resolve: async () => [address], connect }),
  });
  return connect;
}

async function failure(url = "https://stats.example.test/index.php") {
  try {
    await createAnalyticsHttp()({ url, form: { token_auth: TOKEN } });
  } catch (error) {
    expect(error).toBeInstanceOf(AnalyticsClientError);
    const known = error as AnalyticsClientError;
    // Whatever went wrong, the token is in no error.
    expect(
      JSON.stringify([known.message, known.stack, known.targetHost]),
    ).not.toContain(TOKEN);
    return known;
  }
  throw new Error("expected the request to fail");
}

afterEach(() => __setAnalyticsTransportForTests());

describe("analytics http", () => {
  it("sends a form as a POST body and parses the answer", async () => {
    const connect = serve(() => ({ body: '{"ok":true}' }));
    await expect(
      createAnalyticsHttp()({
        url: "https://stats.example.test/index.php",
        form: { token_auth: TOKEN },
      }),
    ).resolves.toEqual({ ok: true });
    const [url, , init] = connect.mock.calls[0]!;
    expect(url.href).not.toContain(TOKEN);
    expect(init.method).toBe("POST");
    expect(String(init.body)).toContain(TOKEN);
  });

  it("refuses a private address before anything is sent", async () => {
    const connect = serve(() => ({}), "10.0.0.5");
    expect((await failure()).code).toBe("BASE_URL_NOT_ALLOWED");
    expect(connect).not.toHaveBeenCalled();
  });

  it("refuses an http address before anything is sent", async () => {
    const connect = serve(() => ({}));
    const error = await failure("http://stats.example.test/index.php");
    expect(error.code).toBe("BASE_URL_NOT_ALLOWED");
    expect(connect).not.toHaveBeenCalled();
  });

  it("does not follow a redirect and names only the target host", async () => {
    const connect = serve(() => ({
      status: 302,
      headers: { location: "https://other.example.test/login?next=/secret" },
    }));
    const error = await failure();
    expect(error.code).toBe("BASE_URL_REDIRECTS");
    expect(error.targetHost).toBe("other.example.test");
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, "AUTH_ERROR"],
    [403, "AUTH_ERROR"],
    [402, "PLAN_REQUIRED"],
    [404, "PROPERTY_NOT_FOUND"],
    [429, "RATE_LIMIT"],
    [500, "QUERY_ERROR"],
  ])(
    "reads status %i as %s, without the source's words",
    async (status, code) => {
      serve(() => ({ status, body: JSON.stringify({ message: TOKEN }) }));
      expect((await failure()).code).toBe(code);
    },
  );

  it("lets a source read a status its own way", async () => {
    serve(() => ({ status: 403 }));
    await expect(
      createAnalyticsHttp({
        mapStatus: (status) =>
          status === 403
            ? new AnalyticsClientError("plan", "PLAN_REQUIRED")
            : null,
      })({ url: "https://stats.example.test/x" }),
    ).rejects.toMatchObject({ code: "PLAN_REQUIRED" });
  });

  it("refuses an answer over the size cap", async () => {
    serve(() => ({ body: Buffer.alloc(ANALYTICS_HTTP_MAX_BYTES + 1, 32) }));
    expect((await failure()).code).toBe("TOO_LARGE");
  });

  it("refuses an answer that is not JSON", async () => {
    serve(() => ({ body: "<html>" }));
    expect((await failure()).code).toBe("QUERY_ERROR");
  });

  it("waits for its turn inside the allowed time, then gives up", async () => {
    serve(() => ({}));
    const sleep = vi.fn(async () => {});
    let calls = 0;
    const limiter = vi.fn(async () => ({
      allowed: ++calls > 1,
      resetAt: Math.floor(Date.now() / 1000) + 10,
    }));
    const connect = vi.fn<Connect>(async () => ({
      status: 200,
      headers: new Headers(),
      body: Readable.from([Buffer.from("{}")]),
    }));
    __setAnalyticsTransportForTests({
      fetch: createSafeFetch({
        resolve: async () => ["93.184.216.34"],
        connect,
      }),
      limiter,
      sleep,
    });
    const budget = { key: "analytics:umami:1", limit: 45, windowSeconds: 15 };
    await createAnalyticsHttp({ budget, maxWaitSeconds: 60 })({
      url: "https://stats.example.test/x",
    });
    expect(sleep).toHaveBeenCalledTimes(1);

    calls = 0;
    await expect(
      createAnalyticsHttp({ budget })({ url: "https://stats.example.test/x" }),
    ).rejects.toMatchObject({ code: "RATE_LIMIT" });
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
