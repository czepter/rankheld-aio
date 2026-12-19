import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  evalScript: vi.fn(),
  findById: vi.fn(),
  updateTokens: vi.fn(),
  requestBingToken: vi.fn(),
}));

vi.mock("#server/infra/logger", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { componentLogger: () => log };
});
vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({ set: mocks.set, eval: mocks.evalScript }),
}));
vi.mock("#server/repositories/bing-connection.repo", () => ({
  findById: mocks.findById,
  updateTokens: mocks.updateTokens,
}));
vi.mock("#server/services/bing/transport", () => ({
  requestBingToken: mocks.requestBingToken,
  createBingTransport: vi.fn(),
}));
vi.mock("#server/utils/google-oauth", () => ({
  encryptToken: async (value: string) => `enc(${value})`,
  decryptToken: async (value: string) => value.replace(/^enc\((.*)\)$/, "$1"),
}));

const { BingClientError } = await import("#server/services/bing/errors");
const {
  __setBingTokenDepsForTests,
  exchangeCode,
  getValidAccessToken,
  refreshAccessToken,
} = await import("../token");

const NOW = new Date("2026-12-19T12:00:00Z").getTime();

function connection(expiresInSeconds: number, id = 7) {
  return {
    id,
    accessTokenEncrypted: "enc(old-access)",
    refreshTokenEncrypted: "enc(old-refresh)",
    expiresAt: new Date(NOW + expiresInSeconds * 1000),
  };
}

describe("bing token lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    __setBingTokenDepsForTests({ sleep: async () => {} });
    process.env.BING_CLIENT_ID = "client";
    process.env.BING_CLIENT_SECRET = "secret";
    process.env.OAUTH_STATE_SECRET = "state-secret";
    process.env.GSC_TOKEN_ENC_KEY = "k".repeat(64);
    process.env.BETTER_AUTH_URL = "https://app.test";
    mocks.set.mockResolvedValue("OK");
    mocks.evalScript.mockResolvedValue(1);
  });

  it("reuses a token that has more than 120 s left", async () => {
    const token = await getValidAccessToken(connection(600));
    expect(token).toBe("old-access");
    expect(mocks.requestBingToken).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("refreshes under 120 s and persists a rotated refresh token", async () => {
    mocks.findById.mockResolvedValue(connection(60));
    mocks.requestBingToken.mockResolvedValue({
      accessToken: "new-access",
      refreshToken: "new-refresh",
      expiresInSeconds: 3599,
      scope: null,
    });

    const token = await getValidAccessToken(connection(60));

    expect(token).toBe("new-access");
    expect(mocks.requestBingToken).toHaveBeenCalledWith({
      client_id: "client",
      client_secret: "secret",
      grant_type: "refresh_token",
      refresh_token: "old-refresh",
    });
    expect(mocks.updateTokens).toHaveBeenCalledWith(7, {
      accessTokenEncrypted: "enc(new-access)",
      refreshTokenEncrypted: "enc(new-refresh)",
      expiresAt: new Date(NOW + 3599_000),
    });
  });

  it("keeps the stored refresh token when Bing sends none", async () => {
    mocks.findById.mockResolvedValue(connection(60));
    mocks.requestBingToken.mockResolvedValue({
      accessToken: "new-access",
      refreshToken: null,
      expiresInSeconds: 3599,
      scope: null,
    });

    await getValidAccessToken(connection(10));

    const values = mocks.updateTokens.mock.calls[0]![1] as Record<
      string,
      unknown
    >;
    expect(values).not.toHaveProperty("refreshTokenEncrypted");
    expect(values.accessTokenEncrypted).toBe("enc(new-access)");
  });

  it("takes the lock with NX and a TTL beyond the HTTP timeout and releases it", async () => {
    mocks.findById.mockResolvedValue(connection(60));
    mocks.requestBingToken.mockResolvedValue({
      accessToken: "a",
      refreshToken: null,
      expiresInSeconds: 3599,
      scope: null,
    });

    await getValidAccessToken(connection(60));

    const [key, , ex, ttl, nx] = mocks.set.mock.calls[0]!;
    expect(key).toBe("bing-refresh-lock:7");
    expect([ex, ttl, nx]).toEqual(["EX", 90, "NX"]);
    expect(mocks.evalScript).toHaveBeenCalledTimes(1);
    expect(mocks.evalScript.mock.calls[0]![2]).toBe("bing-refresh-lock:7");
  });

  it("refreshes a stored token that still looks fresh when Bing rejected it", async () => {
    mocks.findById.mockResolvedValue(connection(3000));
    mocks.requestBingToken.mockResolvedValue({
      accessToken: "new-access",
      refreshToken: null,
      expiresInSeconds: 3599,
      scope: null,
    });

    const token = await refreshAccessToken(connection(3000), {
      rejectedAccessToken: "old-access",
    });

    expect(token).toBe("new-access");
    expect(mocks.requestBingToken).toHaveBeenCalledTimes(1);
  });

  it("keeps a fresh stored token that differs from the rejected one", async () => {
    mocks.findById.mockResolvedValue({
      ...connection(3000),
      accessTokenEncrypted: "enc(rotated-by-other)",
    });

    const token = await refreshAccessToken(connection(3000), {
      rejectedAccessToken: "old-access",
    });

    expect(token).toBe("rotated-by-other");
    expect(mocks.requestBingToken).not.toHaveBeenCalled();
  });

  it("refreshes a fresh token when forced", async () => {
    mocks.findById.mockResolvedValue(connection(3000));
    mocks.requestBingToken.mockResolvedValue({
      accessToken: "forced",
      refreshToken: null,
      expiresInSeconds: 3599,
      scope: null,
    });

    expect(await refreshAccessToken(connection(3000), { force: true })).toBe(
      "forced",
    );
  });

  it("uses a token another worker refreshed while this one waited for the lock", async () => {
    mocks.findById.mockResolvedValue({
      ...connection(3000),
      accessTokenEncrypted: "enc(fresh-access)",
    });

    const token = await getValidAccessToken(connection(10));

    expect(token).toBe("fresh-access");
    expect(mocks.requestBingToken).not.toHaveBeenCalled();
    expect(mocks.updateTokens).not.toHaveBeenCalled();
  });

  it("waits for the lock holder and returns its token", async () => {
    mocks.set.mockResolvedValue(null);
    mocks.findById
      .mockResolvedValueOnce(connection(10))
      .mockResolvedValueOnce({
        ...connection(3000),
        accessTokenEncrypted: "enc(holder-access)",
      });

    const token = await getValidAccessToken(connection(10));

    expect(token).toBe("holder-access");
    expect(mocks.requestBingToken).not.toHaveBeenCalled();
  });

  it("fails with RATE_LIMIT when the holder never writes a token", async () => {
    mocks.set.mockResolvedValue(null);
    mocks.findById.mockResolvedValue(connection(10));

    await expect(getValidAccessToken(connection(10))).rejects.toMatchObject({
      code: "RATE_LIMIT",
    });
  });

  it("passes an invalid_grant (AUTH_ERROR) through and still releases the lock", async () => {
    mocks.findById.mockResolvedValue(connection(10));
    mocks.requestBingToken.mockRejectedValue(
      new BingClientError("AUTH_ERROR", "token", { status: 400 }),
    );

    await expect(getValidAccessToken(connection(10))).rejects.toMatchObject({
      code: "AUTH_ERROR",
    });
    expect(mocks.updateTokens).not.toHaveBeenCalled();
    expect(mocks.evalScript).toHaveBeenCalledTimes(1);
  });

  it("stores the granted scopes when the refresh reports them", async () => {
    mocks.findById.mockResolvedValue(connection(10));
    mocks.requestBingToken.mockResolvedValue({
      accessToken: "a",
      refreshToken: null,
      expiresInSeconds: 3599,
      scope: "webmaster.manage",
    });

    await getValidAccessToken(connection(10));

    expect(mocks.updateTokens.mock.calls[0]![1]).toMatchObject({
      scopes: ["webmaster.manage"],
    });
  });
});

describe("exchangeCode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BING_CLIENT_ID = "client";
    process.env.BING_CLIENT_SECRET = "secret";
    process.env.OAUTH_STATE_SECRET = "state-secret";
    process.env.GSC_TOKEN_ENC_KEY = "k".repeat(64);
    process.env.BETTER_AUTH_URL = "https://app.test";
  });

  it("posts the code with the redirect uri", async () => {
    mocks.requestBingToken.mockResolvedValue({
      accessToken: "a",
      refreshToken: "r",
      expiresInSeconds: 3599,
      scope: null,
    });

    await exchangeCode("the-code");

    expect(mocks.requestBingToken).toHaveBeenCalledWith({
      client_id: "client",
      client_secret: "secret",
      code: "the-code",
      grant_type: "authorization_code",
      redirect_uri: "https://app.test/api/bing/oauth-callback",
    });
  });

  it("answers 503 when the instance has no Bing client", async () => {
    delete process.env.BING_CLIENT_ID;
    await expect(exchangeCode("x")).rejects.toMatchObject({
      statusCode: 503,
    });
  });
});
