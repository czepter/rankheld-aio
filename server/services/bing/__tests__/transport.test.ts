import { describe, expect, it, vi } from "vitest";

import {
  bingErrorBody,
  bingFixtures,
  fakeBingServer,
  type FakeBingAnswer,
  type FakeBingRequest,
  wcf,
} from "#server/test/bing-fake-server";
import { createFakeBingTransport } from "#server/test/bing-fake-transport";

import { BingClientError } from "../errors";
import {
  BING_API_BASE,
  collectLinkCounts,
  createBingTransport,
  encodeParam,
  requestBingToken,
} from "../transport";

const SITE = "https://www.example.test/";
const TOKEN = "tok-secret-123";

function setup(handle: (request: FakeBingRequest) => FakeBingAnswer) {
  const server = fakeBingServer(handle, { install: false });
  const transport = createBingTransport({
    accessToken: TOKEN,
    connectionId: 7,
    deps: server.deps,
  });
  return { ...server, transport };
}

describe("encodeParam", () => {
  it("sends siteUrl and numbers plain, text parameters as JSON strings", () => {
    expect(encodeParam("siteUrl", SITE)).toBe(SITE);
    expect(encodeParam("page", 3)).toBe("3");
    expect(encodeParam("link", "https://a.test/x")).toBe('"https://a.test/x"');
    expect(encodeParam("query", 'say "hi"')).toBe('"say \\"hi\\""');
  });
});

describe("createBingTransport requests", () => {
  it("sends a GET with the Bearer header, the plain site and no redirects", async () => {
    const { transport, requests } = setup(() => ({
      body: bingFixtures.traffic([
        { day: "2026-03-07", clicks: 1, impressions: 2 },
      ]),
    }));
    const rows = await transport.getRankAndTrafficStats(SITE);
    expect(rows).toHaveLength(1);
    const [request] = requests;
    expect(request?.method).toBe("GET");
    expect(
      request?.url.href.startsWith(`${BING_API_BASE}/GetRankAndTrafficStats?`),
    ).toBe(true);
    expect(request?.params.get("siteUrl")).toBe(SITE);
    expect(request?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(request?.url.href).not.toContain(TOKEN);
  });

  it("quotes link, leaves page numeric", async () => {
    const { transport, requests } = setup(() => ({
      body: wcf({ Details: [], TotalPages: 1 }),
    }));
    await transport.getUrlLinks(SITE, "https://www.example.test/a", 2);
    expect(requests[0]?.params.get("link")).toBe(
      '"https://www.example.test/a"',
    );
    expect(requests[0]?.params.get("page")).toBe("2");
  });

  it("unwraps d and ignores __type", async () => {
    const { transport } = setup(() => ({
      body: bingFixtures.sites([{ url: SITE }]),
    }));
    expect(await transport.getUserSites()).toEqual([
      { siteUrl: SITE, verified: true },
    ]);
  });

  it("does not follow a redirect", async () => {
    const { transport, requests } = setup(() => ({
      status: 302,
      headers: { location: "https://elsewhere.example.test/" },
    }));
    await expect(transport.getUserSites()).rejects.toMatchObject({
      code: "TRANSIENT",
    });
    expect(requests).toHaveLength(1);
  });

  it("takes a turn at the limiter before every request", async () => {
    const limiter = vi.fn(async () => ({ allowed: true, resetAt: 0 }));
    const server = fakeBingServer(() => ({ body: wcf([]) }), {
      install: false,
    });
    const transport = createBingTransport({
      accessToken: TOKEN,
      connectionId: 7,
      deps: { ...server.deps, limiter },
    });
    await transport.getQueryStats(SITE);
    await transport.getPageStats(SITE);
    expect(limiter).toHaveBeenCalledTimes(2);
    expect(limiter).toHaveBeenCalledWith("bing:rl:7");
  });

  it("waits for a refused turn, and fails with RATE_LIMIT past the budget", async () => {
    const server = fakeBingServer(() => ({ body: wcf([]) }), {
      install: false,
    });
    const sleep = vi.fn(async () => {});
    const now = Math.floor(Date.now() / 1000);
    let calls = 0;
    const waits = createBingTransport({
      accessToken: TOKEN,
      connectionId: 1,
      deps: {
        ...server.deps,
        sleep,
        limiter: async () => ({ allowed: ++calls > 1, resetAt: now + 60 }),
      },
    });
    await waits.getQueryStats(SITE);
    // One token per second: sleeps 1 s, not the 60 s the window reports.
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(1000);

    const blocked = createBingTransport({
      accessToken: TOKEN,
      connectionId: 1,
      deps: {
        ...server.deps,
        sleep,
        limiter: async () => ({ allowed: false, resetAt: now + 600 }),
      },
    });
    await expect(blocked.getQueryStats(SITE)).rejects.toMatchObject({
      code: "RATE_LIMIT",
    });
    const failing = createBingTransport({
      accessToken: TOKEN,
      connectionId: 1,
      deps: {
        ...server.deps,
        limiter: async () => {
          throw new Error("redis down");
        },
      },
    });
    await expect(failing.getQueryStats(SITE)).rejects.toMatchObject({
      code: "RATE_LIMIT",
    });
  });
});

describe("createBingTransport errors", () => {
  it("maps a 400 body to its class and carries no body text or token", async () => {
    const { transport } = setup(() => ({
      status: 400,
      body: bingErrorBody(14, "NotAuthorized private-detail"),
    }));
    const error = await transport.getQueryStats(SITE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BingClientError);
    expect((error as BingClientError).code).toBe("PERMISSION_ERROR");
    expect((error as BingClientError).message).toBe(
      "Bing GetQueryStats failed: PERMISSION_ERROR",
    );
    expect(JSON.stringify(error)).not.toContain(TOKEN);
    expect(String((error as Error).stack)).not.toContain("private-detail");
  });

  it("maps 401 to AUTH_ERROR and keeps Retry-After on a throttle", async () => {
    const auth = setup(() => ({ status: 401 }));
    await expect(auth.transport.getUserSites()).rejects.toMatchObject({
      code: "AUTH_ERROR",
    });
    const throttled = setup(() => ({
      status: 400,
      headers: { "retry-after": "17" },
      body: bingErrorBody(4, "ThrottleUser"),
    }));
    await expect(throttled.transport.getUserSites()).rejects.toMatchObject({
      code: "RATE_LIMIT",
      details: { retryAfterSeconds: 17 },
    });
  });

  it("treats an ErrorCode under a 200 as an error", async () => {
    const { transport } = setup(() => ({
      body: bingErrorBody(3, "InvalidApiKey"),
    }));
    await expect(transport.getUserSites()).rejects.toMatchObject({
      code: "AUTH_ERROR",
    });
  });

  it("raises SCHEMA for a body that is not JSON or has the wrong shape", async () => {
    const html = setup(() => ({ body: "<html>" }));
    await expect(html.transport.getQueryStats(SITE)).rejects.toMatchObject({
      code: "SCHEMA",
    });
    const shape = setup(() => ({ body: wcf({ not: "a list" }) }));
    await expect(shape.transport.getQueryStats(SITE)).rejects.toMatchObject({
      code: "SCHEMA",
    });
  });

  it("raises TRANSIENT when the host cannot be reached", async () => {
    const server = fakeBingServer(() => ({}), { install: false });
    const transport = createBingTransport({
      accessToken: TOKEN,
      connectionId: 1,
      deps: {
        ...server.deps,
        fetch: async () => ({
          requestedUrl: "",
          hops: [],
          firstStatus: null,
          finalStatus: null,
          finalUrl: "",
          headers: new Headers(),
          robotsTags: [],
          contentType: null,
          body: null,
          bytesRead: 0,
          truncated: false,
          responseTimeMs: null,
          error: { code: "TIMEOUT", message: "slow" },
        }),
      },
    });
    await expect(transport.getUserSites()).rejects.toMatchObject({
      code: "TRANSIENT",
    });
  });
});

describe("submitUrlBatch", () => {
  it("POSTs JSON with the site and the list", async () => {
    const { transport, requests } = setup(() => ({ body: wcf(null) }));
    await transport.submitUrlBatch(SITE, [`${SITE}a`, `${SITE}b`]);
    const [request] = requests;
    expect(request?.method).toBe("POST");
    expect(request?.methodName).toBe("SubmitUrlBatch");
    expect(JSON.parse(request?.body ?? "")).toEqual({
      siteUrl: SITE,
      urlList: [`${SITE}a`, `${SITE}b`],
    });
    expect(request?.headers["content-type"]).toContain("application/json");
  });

  it("falls back once to SubmitUrlbatch on an HTTP 404", async () => {
    const { transport, requests } = setup((request) =>
      request.methodName === "SubmitUrlBatch"
        ? { status: 404 }
        : { body: wcf(null) },
    );
    await transport.submitUrlBatch(SITE, [`${SITE}a`]);
    expect(requests.map((request) => request.methodName)).toEqual([
      "SubmitUrlBatch",
      "SubmitUrlbatch",
    ]);
  });

  it("does not fall back on other errors, and refuses more than 500 URLs", async () => {
    const { transport, requests } = setup(() => ({
      status: 400,
      body: bingErrorBody(8, "InvalidParameter"),
    }));
    await expect(
      transport.submitUrlBatch(SITE, [`${SITE}a`]),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(requests).toHaveLength(1);
    const urls = Array.from({ length: 501 }, (_, i) => `${SITE}${i}`);
    await expect(transport.submitUrlBatch(SITE, urls)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(requests).toHaveLength(1);
  });

  it("sends nothing for an empty list", async () => {
    const { transport, requests } = setup(() => ({ body: wcf(null) }));
    await transport.submitUrlBatch(SITE, []);
    expect(requests).toHaveLength(0);
  });
});

describe("requestBingToken", () => {
  it("posts the form and parses the answer", async () => {
    const server = fakeBingServer(
      () => ({
        body: {
          access_token: "a",
          token_type: "bearer",
          expires_in: 3599,
          refresh_token: "r",
        },
      }),
      { install: false },
    );
    const token = await requestBingToken(
      {
        grant_type: "refresh_token",
        refresh_token: "old",
        client_id: "c",
        client_secret: "s",
      },
      server.deps,
    );
    expect(token).toMatchObject({ accessToken: "a", refreshToken: "r" });
    const [request] = server.requests;
    expect(request?.method).toBe("POST");
    expect(request?.url.href).toBe(
      "https://www.bing.com/webmasters/oauth/token",
    );
    expect(request?.params.get("grant_type")).toBe("refresh_token");
    expect(request?.url.search).toBe("");
  });

  it("maps 400 and 401 to AUTH_ERROR and 5xx to TRANSIENT without the body", async () => {
    for (const [status, code] of [
      [400, "AUTH_ERROR"],
      [401, "AUTH_ERROR"],
      [502, "TRANSIENT"],
      [429, "RATE_LIMIT"],
    ] as const) {
      const server = fakeBingServer(
        () => ({
          status,
          body: { error: "invalid_grant", leak: "refresh-token-xyz" },
        }),
        { install: false },
      );
      const error = await requestBingToken(
        { grant_type: "refresh_token" },
        server.deps,
      ).catch((e: unknown) => e);
      expect((error as BingClientError).code).toBe(code);
      expect(JSON.stringify(error)).not.toContain("refresh-token-xyz");
      expect((error as Error).message).not.toContain("refresh-token-xyz");
    }
  });
});

describe("collectLinkCounts", () => {
  it("reads pages until TotalPages", async () => {
    const transport = createFakeBingTransport({
      linkCountPages: [
        { links: [{ url: "a", count: 1 }], totalPages: 3 },
        { links: [{ url: "b", count: 1 }], totalPages: 3 },
        { links: [{ url: "c", count: 1 }], totalPages: 3 },
      ],
    });
    const result = await collectLinkCounts(transport, SITE);
    expect(result.pages).toHaveLength(3);
    expect(result.truncated).toBe(false);
    expect(transport.calls.map((call) => call.args[1])).toEqual([0, 1, 2]);
  });

  it("stops at the cap and says so", async () => {
    const transport = createFakeBingTransport({
      linkCountPages: Array.from({ length: 10 }, () => ({
        links: [],
        totalPages: 100,
      })),
    });
    const result = await collectLinkCounts(transport, SITE, 4);
    expect(result.pages).toHaveLength(4);
    expect(result.truncated).toBe(true);
  });
});
