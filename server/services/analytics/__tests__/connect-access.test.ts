/* Who may connect an analytics source (RANKH-111), and every path that does. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventHandler } from "h3";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";

const mocks = vi.hoisted(() => ({
  setting: vi.fn(),
  user: vi.fn(),
  requireProjectAccess: vi.fn(),
  source: vi.fn(),
  sources: vi.fn(),
  insertSource: vi.fn(),
  updateSource: vi.fn(),
  deleteSource: vi.fn(),
  dateBounds: vi.fn(),
  gaFind: vi.fn(),
  gaInsert: vi.fn(),
  tokenFind: vi.fn(),
  tokenInsert: vi.fn(),
  replaceToken: vi.fn(),
  getToken: vi.fn(),
  getSite: vi.fn(),
  createTokenProvider: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("h3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("h3")>()),
  sendRedirect: (_event: unknown, to: string) => mocks.redirect(to),
}));

vi.mock("#server/infra/logger", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { componentLogger: () => log };
});
vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/repositories/instance-setting.repo", () => ({
  findByKeys: mocks.setting,
}));
vi.mock("#server/repositories/user.repo", () => ({ findById: mocks.user }));
vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/repositories/analytics-source.repo", () => ({
  findByProjectId: mocks.source,
  findByProjectIdWithConnection: mocks.source,
  findByProjectIds: mocks.sources,
  findByConnectionIds: vi.fn(async () => []),
  findByTokenConnectionId: vi.fn(async () => []),
  insertSource: mocks.insertSource,
  updateSource: mocks.updateSource,
  deleteByProjectIdReturning: mocks.deleteSource,
}));
vi.mock("#server/repositories/analytics-daily.repo", () => ({
  dateBounds: mocks.dateBounds,
  unmatchedSummary: vi.fn(async () => ({
    count: 0,
    sessions: 0,
    totalSessions: 0,
  })),
  totalsInRange: vi.fn(),
  dailySeries: vi.fn(),
  deleteRowsFrom: vi.fn(),
}));
vi.mock("#server/repositories/ga-connection.repo", () => ({
  findById: mocks.gaFind,
  findByIdForUser: mocks.gaFind,
  insert: mocks.gaInsert,
  clearReauthRequired: vi.fn(),
}));
vi.mock("#server/repositories/analytics-token-connection.repo", () => ({
  findByIdForUser: mocks.tokenFind,
  insert: mocks.tokenInsert,
  replaceToken: mocks.replaceToken,
  clearReauthRequired: vi.fn(),
  deleteUnusedByIds: vi.fn(async () => 0),
}));
vi.mock("#server/repositories/sync-event.repo", () => ({}));
vi.mock("#server/repositories/search-opportunity.repo", () => ({
  deleteForProject: vi.fn(),
}));
vi.mock("#server/services/analytics/grants", () => ({
  pruneAbandonedGaConnections: vi.fn(async () => undefined),
  pruneAbandonedTokenConnections: vi.fn(async () => undefined),
  releaseGaConnections: vi.fn(async () => ({ deleted: 1, revoked: false })),
  mayRevokeGrant: vi.fn(async () => false),
  revokeTokens: vi.fn(),
}));
vi.mock("#server/services/analytics/jobs", () => ({
  requeueGaBackfill: vi.fn(),
}));
vi.mock("#server/services/analytics/sync", () => ({
  backfillWindows: vi.fn(),
  todayInZone: () => "2026-12-23",
}));
vi.mock("#server/services/analytics/ga-transport", () => ({
  GaClientError: class extends Error {},
  getGaTransport: vi.fn(async () => ({})),
}));
vi.mock("#server/services/analytics/providers/google", () => ({
  createGoogleProvider: () => ({ getSite: mocks.getSite }),
}));
vi.mock("#server/services/analytics/providers/factory", () => ({
  createTokenProvider: mocks.createTokenProvider,
}));
vi.mock("#server/utils/ga-oauth", () => ({
  getGaOAuthClient: async () => ({
    generateAuthUrl: () => "https://accounts.example/consent",
    getToken: mocks.getToken,
  }),
  createGaOAuthState: () => "state",
  verifyGaOAuthState: () => ({ projectCuid: "p1" }),
}));
vi.mock("#server/utils/google-oauth", () => ({
  isGoogleOAuthConfigured: () => true,
  encryptToken: async (token: string) => `enc:${token}`,
  decryptToken: async (token: string) => token,
  readOAuthStateLocale: () => undefined,
  readOAuthStateTarget: () => ({ projectCuid: "p1" }),
}));
vi.mock("#server/utils/oauth-nonce", () => ({
  createOAuthNonce: () => "nonce",
  setOAuthNonceCookie: vi.fn(),
  takeOAuthNonce: () => "nonce",
  oauthStateMatchesNonce: () => true,
}));
vi.mock("#server/utils/ga-sync", () => ({ enqueueGaBackfill: vi.fn() }));

const access = await import("#server/services/analytics/connect-access");
const connect = await import("#server/services/analytics/connect");
const tokens = await import("#server/services/analytics/token-connections");
const { getAnalyticsSummary } = await import("#server/services/analytics/read");
const { ServiceError } = await import("#server/services/errors");

const source = (over: Record<string, unknown> = {}) => ({
  id: 9,
  cuid: "a9",
  projectId: 5,
  provider: "google",
  siteId: "123456",
  siteName: "Example",
  baseUrl: null,
  timeZone: "Europe/Berlin",
  currency: "EUR",
  accountName: null,
  gaConnectionId: 7,
  tokenConnectionId: null,
  gaConnection: { id: 7, reauthRequiredAt: null },
  tokenConnection: null,
  disconnectedAt: null,
  lastSyncAt: null,
  lastSyncStatus: "completed",
  lastSyncNotes: null,
  backfillStatus: "completed",
  backfillMonths: 14,
  ...over,
});

const settingOn = () =>
  mocks.setting.mockResolvedValue([
    { key: "analytics.connectForEveryone", value: true },
  ]);
const admin = (over: Record<string, unknown> = {}) =>
  mocks.user.mockResolvedValue({ role: "admin", bannedAt: null, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.GSC_TOKEN_ENC_KEY = "test";
  mocks.setting.mockResolvedValue([]);
  mocks.user.mockResolvedValue({ role: "user", bannedAt: null });
  mocks.requireProjectAccess.mockResolvedValue({ id: 5, cuid: "p1" });
  mocks.source.mockResolvedValue(null);
  mocks.dateBounds.mockResolvedValue(null);
  mocks.gaFind.mockResolvedValue({ id: 7, userId: "u1" });
  mocks.gaInsert.mockResolvedValue({ id: 7 });
  mocks.tokenFind.mockResolvedValue({
    id: 3,
    provider: "matomo",
    baseUrl: "https://stats.example.test",
    tokenEncrypted: "enc",
  });
  mocks.tokenInsert.mockResolvedValue({
    id: 3,
    provider: "matomo",
    baseUrl: "https://stats.example.test",
    reauthRequiredAt: null,
  });
  mocks.getSite.mockResolvedValue({
    siteName: "Example",
    accountName: null,
    currency: "EUR",
    timeZone: "Europe/Berlin",
  });
  mocks.createTokenProvider.mockReturnValue({
    listSites: async () => [],
    getSite: mocks.getSite,
  });
  mocks.getToken.mockResolvedValue({
    tokens: {
      access_token: "access",
      refresh_token: "refresh",
      scope: "https://www.googleapis.com/auth/analytics.readonly",
    },
  });
  mocks.insertSource.mockResolvedValue({ id: 9, cuid: "a9" });
  mocks.updateSource.mockResolvedValue({ id: 9, cuid: "a9" });
});

describe("mayConnectAnalytics", () => {
  it.each([
    ["setting off, user", false, "user", null, false],
    ["setting off, admin", false, "admin", null, true],
    ["setting off, banned admin", false, "admin", new Date(), false],
    ["setting on, user", true, "user", null, true],
  ])("%s", async (_name, on, role, bannedAt, expected) => {
    if (on) settingOn();
    mocks.user.mockResolvedValue({ role, bannedAt });

    expect(await access.mayConnectAnalytics("u1")).toBe(expected);
  });

  it("refuses with its code, and stays closed for an invalid value", async () => {
    mocks.setting.mockResolvedValue([
      { key: "analytics.connectForEveryone", value: "yes" },
    ]);

    await expect(access.assertMayConnectAnalytics("u1")).rejects.toMatchObject({
      statusCode: 403,
      data: {
        code: "analytics_connect_disabled",
        messages: { de: expect.any(String), en: expect.any(String) },
      },
    });
  });
});

describe("the access state", () => {
  const gone = source({
    disconnectedAt: new Date(),
    gaConnectionId: null,
    gaConnection: null,
  });
  // The member who connected it left: no connection, but not disconnected.
  const orphaned = source({ gaConnectionId: null, gaConnection: null });
  const days = { first: "2026-01-01", last: "2026-02-01" };

  it.each([
    ["no source", null, null, false, false],
    ["a connected source", source(), null, true, true],
    ["disconnected with days", gone, days, true, false],
    ["disconnected without days", gone, null, false, false],
    ["orphaned with days", orphaned, days, true, false],
    ["orphaned without days", orphaned, null, false, false],
  ])("%s", async (_name, row, bounds, visible, connected) => {
    mocks.dateBounds.mockResolvedValue(bounds);

    expect(await access.analyticsAccessOfSource(false, row)).toEqual({
      canConnect: false,
      visible,
      connected,
    });
  });

  it("asks once for the person and once for all sources of a list", async () => {
    mocks.sources.mockResolvedValue([source()]);

    const list = await access.listAnalyticsAccess("u1", [5, 6]);

    expect(list.get(5)).toMatchObject({ visible: true });
    expect(list.get(6)).toMatchObject({ visible: false });
    expect(mocks.sources).toHaveBeenCalledTimes(1);
    expect(mocks.user).toHaveBeenCalledTimes(1);
    expect(mocks.dateBounds).not.toHaveBeenCalled();
  });

  it("nobody connects from a job", async () => {
    settingOn();
    expect(
      await access.mayActorConnectAnalytics({ reason: "job" } as never),
    ).toBe(false);
  });
});

const paths: Array<[string, () => Promise<unknown>]> = [
  ["start of the sign-in", () => connect.startGaOauth("u1", "p1")],
  [
    "callback with a valid state",
    () => connect.completeGaOauth("u1", "state", "code", "a@b.c"),
  ],
  [
    "connect",
    () =>
      connect.connectAnalyticsSource("u1", "p1", {
        connectionId: 7,
        siteId: "123456",
      }),
  ],
  [
    "new token connection",
    () =>
      tokens.createTokenConnection("u1", {
        provider: "matomo",
        hosting: "own",
        baseUrl: "https://stats.example.test",
        token: "token-12345678",
      }),
  ],
  [
    "replaced token",
    () => tokens.replaceConnectionToken("u1", 3, { token: "token-12345678" }),
  ],
];

const written = () => [
  mocks.gaInsert,
  mocks.tokenInsert,
  mocks.replaceToken,
  mocks.insertSource,
  mocks.updateSource,
];

describe.each(paths)("%s", (_name, run) => {
  it("is refused for a user while closed, before anything happens", async () => {
    await expect(run()).rejects.toMatchObject({
      statusCode: 403,
      data: { code: "analytics_connect_disabled" },
    });
    expect(mocks.getToken).not.toHaveBeenCalled();
    expect(mocks.getSite).not.toHaveBeenCalled();
    expect(mocks.createTokenProvider).not.toHaveBeenCalled();
    for (const write of written()) expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ["an admin", () => admin()],
    ["everyone while open", () => settingOn()],
  ])("passes for %s", async (_who, allow) => {
    allow();
    await expect(run()).resolves.toBeDefined();
  });
});

it("answers 404 for someone else's token connection before refusing", async () => {
  mocks.tokenFind.mockResolvedValue(null);
  await expect(
    tokens.replaceConnectionToken("u1", 3, { token: "token-12345678" }),
  ).rejects.toMatchObject({ statusCode: 404 });
});

describe("fetching the bound source again", () => {
  const again = (over: Record<string, unknown> = {}) =>
    connect.connectAnalyticsSource("u1", "p1", {
      provider: "google",
      connectionId: 7,
      siteId: "123456",
      reconnect: true,
      ...over,
    });

  it("is allowed while closed", async () => {
    mocks.source.mockResolvedValue(source());

    await expect(again()).resolves.toMatchObject({
      message: "Backfill queued",
    });
  });

  it.each([
    ["another site", {}, { siteId: "999" }],
    ["another connection", {}, { connectionId: 8 }],
    ["another source", {}, { provider: "matomo" }],
    ["another time zone", {}, { timeZone: "Asia/Tokyo" }],
    ["no reconnect flag", {}, { reconnect: false }],
    [
      "an expired connection",
      { gaConnection: { id: 7, reauthRequiredAt: new Date() } },
      {},
    ],
    ["a disconnected source", { disconnectedAt: new Date() }, {}],
  ])("is refused for %s", async (_name, row, input) => {
    mocks.source.mockResolvedValue(source(row));

    await expect(again(input)).rejects.toMatchObject({
      data: { code: "analytics_connect_disabled" },
    });
    expect(mocks.getSite).not.toHaveBeenCalled();
    for (const write of written()) expect(write).not.toHaveBeenCalled();
  });

  it("is refused without a source", async () => {
    await expect(again()).rejects.toMatchObject({
      data: { code: "analytics_connect_disabled" },
    });
  });
});

describe("an existing connection of a user who may not connect", () => {
  beforeEach(() => mocks.source.mockResolvedValue(source()));

  it("is read and disconnected as before", async () => {
    expect(
      await connect.getAnalyticsConnectionStatus("u1", "p1"),
    ).toMatchObject({
      status: "ok",
      access: { canConnect: false, visible: true, connected: true },
    });
    expect(await getAnalyticsSummary("u1", "p1")).toMatchObject({
      provider: "google",
      access: { canConnect: false, visible: true },
    });
    await expect(
      connect.disconnectProjectAnalytics({
        userId: "u1",
        projectCuid: "p1",
        deleteData: true,
      }),
    ).resolves.toMatchObject({ disconnected: true });
  });
});

describe("the two browser routes", () => {
  let start: EventHandler;
  let callback: EventHandler;
  const page = "/project/p1/settings/search-console?ga=disabled";

  beforeAll(async () => {
    installNitroGlobals();
    start = (await import("../../../api/analytics/oauth-start.get")).default;
    callback = (await import("../../../api/analytics/oauth-callback.get"))
      .default;
  });
  beforeEach(async () => {
    await mockSession("u1");
  });

  it.each([
    ["start", () => start, { projectCuid: "p1" }, page],
    [
      "callback",
      () => callback,
      { code: "c", state: "s" },
      `http://localhost:9999${page}`,
    ],
  ])("%s redirects a refusal to a page", async (_name, route, query, to) => {
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:9999");

    await callEndpoint(route(), { query });

    expect(mocks.redirect).toHaveBeenCalledWith(to);
    expect(mocks.getToken).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("leaves other errors as they were", async () => {
    mocks.requireProjectAccess.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );

    await expect(
      callEndpoint(start, { query: { projectCuid: "p1" } }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
