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
import { ANALYTICS_SOURCES } from "../providers/registry";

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
    [500, "QUERY_ERROR"],
  ])(
    "reads status %i as %s, without the source's words",
    async (status, code) => {
      serve(() => ({ status, body: JSON.stringify({ message: TOKEN }) }));
      expect((await failure()).code).toBe(code);
    },
  );

  /** A source that answers 429 the given number of times, then succeeds. */
  function busy(times: number, headers: Record<string, string> = {}) {
    let calls = 0;
    const sleep = vi.fn(async (_ms: number) => {});
    const connect = vi.fn<Connect>(async () => ({
      status: ++calls > times ? 200 : 429,
      headers: new Headers(calls > times ? {} : headers),
      body: Readable.from([Buffer.from("{}")]),
    }));
    __setAnalyticsTransportForTests({
      fetch: createSafeFetch({
        resolve: async () => ["93.184.216.34"],
        connect,
      }),
      sleep,
    });
    const request = () =>
      createAnalyticsHttp()({ url: "https://stats.example.test/x" });
    return { connect, sleep, request };
  }

  it("waits as long as a 429 says and asks once more", async () => {
    const { connect, sleep, request } = busy(1, { "retry-after": "12" });
    await expect(request()).resolves.toEqual({});
    expect(sleep.mock.calls).toEqual([[12_000]]);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["in seconds", "61"],
    ["as a date", new Date(Date.now() + 3_600_000).toUTCString()],
  ])(
    "fails at once when a 429 asks for over a minute %s",
    async (_n, after) => {
      const { connect, sleep, request } = busy(1, { "retry-after": after });
      await expect(request()).rejects.toMatchObject({ code: "RATE_LIMIT" });
      expect(sleep).not.toHaveBeenCalled();
      expect(connect).toHaveBeenCalledTimes(1);
    },
  );

  it("waits a full minute when a 429 asks for one", async () => {
    const { sleep, request } = busy(1, { "retry-after": "60" });
    await request();
    expect(sleep.mock.calls).toEqual([[60_000]]);
  });

  it("waits for 429s no more than ten minutes per client", async () => {
    // Every request is refused once and answered when sent again.
    let calls = 0;
    const sleep = vi.fn(async (_ms: number) => {});
    __setAnalyticsTransportForTests({
      fetch: createSafeFetch({
        resolve: async () => ["93.184.216.34"],
        connect: async () => {
          const refused = ++calls % 2 === 1;
          return {
            status: refused ? 429 : 200,
            headers: new Headers(refused ? { "retry-after": "60" } : {}),
            body: Readable.from([Buffer.from("{}")]),
          };
        },
      }),
      sleep,
    });
    const http = createAnalyticsHttp();
    const ask = () => http({ url: "https://stats.example.test/x" });

    for (let i = 0; i < 10; i++) await ask();
    await expect(ask()).rejects.toMatchObject({ code: "RATE_LIMIT" });
    expect(sleep).toHaveBeenCalledTimes(10);

    // Another client, so another job, has its own ten minutes.
    calls = 0;
    await createAnalyticsHttp()({ url: "https://stats.example.test/x" });
    expect(sleep).toHaveBeenCalledTimes(11);
  });

  it("waits a while after a 429 that names no time", async () => {
    const { sleep, request } = busy(1);
    await request();
    expect(sleep.mock.calls).toEqual([[15_000]]);
  });

  it("fails after a second 429", async () => {
    const { connect, sleep, request } = busy(2, { "retry-after": "1" });
    await expect(request()).rejects.toMatchObject({ code: "RATE_LIMIT" });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledTimes(2);
  });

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

describe("request budgets of the hosted services", () => {
  // The limiter is a token bucket: a full bucket can be spent at once and
  // then refills, so one window can see twice the budget.
  it.each([
    ["umami", 50, 15],
    ["plausible", 600, 3600],
  ] as const)(
    "%s stays within %i requests in %i seconds",
    (provider, allowed, seconds) => {
      const { budget } = ANALYTICS_SOURCES[provider].tokenAccess!;
      expect(budget.windowSeconds).toBe(seconds);
      expect(2 * budget.limit).toBeLessThanOrEqual(allowed);
    },
  );
});
