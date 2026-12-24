/*
 * RANKH-126: after Google or Bing send the user back, the app opens in the
 * language the sign-in started in. The services are stubbed; the routes, the
 * signed state and the path prefix run for real. No call leaves the process.
 */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { EventHandler, H3Event } from "h3";

import { ServiceError } from "#server/services/errors";
import { installNitroGlobals } from "#server/test/endpoint";
import { createBingOAuthState } from "#server/utils/bing-oauth";
import { createGaOAuthState } from "#server/utils/ga-oauth";
import { createOAuthState } from "#server/utils/gsc-oauth";
import type { OAuthLocale } from "~~/shared/utils/oauth-locale";

vi.hoisted(() => {
  process.env.OAUTH_STATE_SECRET ??= "test-oauth-state-secret";
  process.env.BETTER_AUTH_URL = "http://localhost:9999";
});

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  completeGsc: vi.fn(),
  startGsc: vi.fn(),
  completeGa: vi.fn(),
  startGa: vi.fn(),
  completeBing: vi.fn(),
  startBing: vi.fn(),
}));

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("#server/services/gsc/oauth-callback", () => ({
  completeGscOauth: mocks.completeGsc,
}));
vi.mock("#server/services/gsc/oauth-start", () => ({
  startGscOauth: mocks.startGsc,
}));
vi.mock("#server/services/analytics/connect", () => ({
  completeGaOauth: mocks.completeGa,
  startGaOauth: mocks.startGa,
}));
vi.mock("#server/services/bing/oauth-callback", () => ({
  completeBingOauth: mocks.completeBing,
}));
vi.mock("#server/services/bing/oauth-start", () => ({
  startBingOauth: mocks.startBing,
}));

function call(
  handler: EventHandler,
  query: Record<string, string>,
): Promise<string> {
  const search = new URLSearchParams(query).toString();
  const path = `/api/test${search ? `?${search}` : ""}`;
  const headers = new Map<string, string>();
  const event = {
    method: "GET",
    path,
    headers: new Headers(),
    context: { params: {} },
    node: {
      req: { method: "GET", url: path, headers: {} },
      res: {
        statusCode: 200,
        setHeader: (name: string, value: string) =>
          headers.set(name.toLowerCase(), value),
        getHeader: (name: string) => headers.get(name.toLowerCase()),
        removeHeader: (name: string) => headers.delete(name.toLowerCase()),
        end: () => undefined,
        writeHead: () => undefined,
      },
    },
  };
  return Promise.resolve(handler(event as unknown as H3Event)).then(
    () => headers.get("location") ?? "",
  );
}

/** The path and query of a redirect, without the origin. */
async function landing(handler: EventHandler, query: Record<string, string>) {
  const location = await call(handler, query);
  const url = new URL(location, "http://localhost:9999");
  expect(url.origin).toBe("http://localhost:9999");
  return `${url.pathname}${url.search}`;
}

type Provider = {
  name: string;
  purposeKey: "gsc" | "ga" | "bing";
  callback: () => Promise<EventHandler>;
  state: (locale?: OAuthLocale) => string;
  otherState: () => string;
  complete: ReturnType<typeof vi.fn>;
  /** Abort, refused/missing-token and success: [result, path] in German. */
  missingToken: { result: unknown; path: string };
  success: { result: unknown; path: string };
  abort: (state: string) => { path: string };
};

const providers: Provider[] = [
  {
    name: "Search Console",
    purposeKey: "gsc",
    callback: async () =>
      (await import("#server/api/gsc/oauth-callback.get")).default,
    state: (locale) => createOAuthState("p1", { locale }),
    otherState: () => createBingOAuthState("p1", { locale: "en" }),
    complete: mocks.completeGsc,
    missingToken: {
      result: { kind: "missing-refresh-token", projectCuid: "p1" },
      path: "/project/p1?gsc=missing-refresh-token",
    },
    success: {
      result: {
        kind: "connected",
        projectCuid: "p1",
        connectionId: 7,
        onboarding: true,
      },
      path: "/project/p1/gsc-select?connectionId=7&onboarding=1",
    },
    abort: () => ({ path: "/dashboard?gsc=access_denied&project=p1" }),
  },
  {
    name: "Google Analytics",
    purposeKey: "ga",
    callback: async () =>
      (await import("#server/api/analytics/oauth-callback.get")).default,
    state: (locale) =>
      createGaOAuthState("p1", { returnTo: "settings-integrations", locale }),
    otherState: () => createOAuthState("p1", { locale: "en" }),
    complete: mocks.completeGa,
    missingToken: {
      result: { kind: "missing-refresh-token", projectCuid: "p1" },
      path: "/project/p1/settings/analytics?ga=missing-refresh-token",
    },
    success: {
      result: { kind: "connected", projectCuid: "p1", connectionId: 7 },
      path: "/project/p1/settings/analytics?ga=select&connectionId=7",
    },
    abort: () => ({ path: "/dashboard?ga=access_denied" }),
  },
  {
    name: "Bing",
    purposeKey: "bing",
    callback: async () =>
      (await import("#server/api/bing/oauth-callback.get")).default,
    state: (locale) =>
      createBingOAuthState("p1", { returnTo: "settings-bing", locale }),
    otherState: () => createGaOAuthState("p1", { locale: "en" }),
    complete: mocks.completeBing,
    missingToken: {
      result: { kind: "missing-refresh-token", projectCuid: "p1" },
      path: "/project/p1/settings/search-console?bing=missing-refresh-token",
    },
    success: {
      result: {
        kind: "connected",
        projectCuid: "p1",
        connectionId: 7,
        returnTo: "settings-bing",
      },
      path: "/project/p1/bing-select?connectionId=7&returnTo=settings-bing",
    },
    abort: () => ({ path: "/dashboard?bing=access_denied" }),
  },
];

const signedIn = () =>
  mocks.getSession.mockResolvedValue({
    user: { id: "u1", email: "u1@example.com" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  signedIn();
});
afterEach(() => vi.useRealTimers());

describe.each(providers)("$name callback", (provider) => {
  let handler: EventHandler;
  beforeAll(async () => {
    handler = await provider.callback();
  });

  const prefixes = [
    ["de", ""],
    ["en", "/en"],
  ] as const;

  it.each(prefixes)(
    "returns after a cancelled sign-in in %s",
    async (locale, prefix) => {
      const state = provider.state(locale);
      expect(await landing(handler, { error: "access_denied", state })).toBe(
        `${prefix}${provider.abort(state).path}`,
      );
    },
  );

  it.each(prefixes)(
    "returns after a missing refresh token in %s",
    async (locale, prefix) => {
      provider.complete.mockResolvedValue(provider.missingToken.result);
      expect(
        await landing(handler, { code: "c", state: provider.state(locale) }),
      ).toBe(`${prefix}${provider.missingToken.path}`);
    },
  );

  it.each(prefixes)(
    "returns after a connection in %s",
    async (locale, prefix) => {
      provider.complete.mockResolvedValue(provider.success.result);
      expect(
        await landing(handler, { code: "c", state: provider.state(locale) }),
      ).toBe(`${prefix}${provider.success.path}`);
    },
  );

  it.each(prefixes)(
    "sends a signed-out user to the login in %s",
    async (locale, prefix) => {
      mocks.getSession.mockResolvedValue(null);
      expect(
        await landing(handler, { code: "c", state: provider.state(locale) }),
      ).toBe(`${prefix}/login?${provider.purposeKey}=auth-required`);
    },
  );

  it("returns in German for a state issued before the language was kept", async () => {
    provider.complete.mockResolvedValue(provider.success.result);
    expect(await landing(handler, { code: "c", state: provider.state() })).toBe(
      provider.success.path,
    );
  });

  it("returns in German for a language the app does not have", async () => {
    provider.complete.mockResolvedValue(provider.success.result);
    const state = provider.state("fr" as OAuthLocale);
    expect(await landing(handler, { code: "c", state })).toBe(
      provider.success.path,
    );
  });

  it("returns in German when the state is forged, foreign or missing", async () => {
    mocks.getSession.mockResolvedValue(null);
    const login = `/login?${provider.purposeKey}=auth-required`;
    const [payload] = provider.state("en").split(".");
    expect(
      await landing(handler, { code: "c", state: `${payload}.forged` }),
    ).toBe(login);
    expect(
      await landing(handler, { code: "c", state: provider.otherState() }),
    ).toBe(login);
    expect(await landing(handler, { code: "c" })).toBe(login);
  });

  it("returns in German once the sign-in took more than 10 minutes", async () => {
    vi.useFakeTimers();
    const state = provider.state("en");
    vi.advanceTimersByTime(600_001);
    mocks.getSession.mockResolvedValue(null);
    expect(await landing(handler, { code: "c", state })).toBe(
      `/login?${provider.purposeKey}=auth-required`,
    );
  });
});

describe("Google Analytics refused for this user", () => {
  const refused = new ServiceError(403, "disabled", {
    code: "analytics_connect_disabled",
    projectCuid: "p1",
  });

  it("returns from the callback in the sign-in's language", async () => {
    const handler = (await import("#server/api/analytics/oauth-callback.get"))
      .default;
    mocks.completeGa.mockRejectedValue(refused);
    expect(
      await landing(handler, {
        code: "c",
        state: createGaOAuthState("p1", { locale: "en" }),
      }),
    ).toBe("/en/project/p1/settings/search-console?ga=disabled");
  });

  it("returns from the start in the language it was given", async () => {
    const handler = (await import("#server/api/analytics/oauth-start.get"))
      .default;
    mocks.startGa.mockRejectedValue(refused);
    expect(await call(handler, { projectCuid: "p1", locale: "en" })).toBe(
      "/en/project/p1/settings/search-console?ga=disabled",
    );
    expect(await call(handler, { projectCuid: "p1" })).toBe(
      "/project/p1/settings/search-console?ga=disabled",
    );
  });
});

describe.each([
  {
    name: "Search Console",
    start: async () =>
      (await import("#server/api/gsc/oauth-start.get")).default,
    service: mocks.startGsc,
  },
  {
    name: "Google Analytics",
    start: async () =>
      (await import("#server/api/analytics/oauth-start.get")).default,
    service: mocks.startGa,
  },
  {
    name: "Bing",
    start: async () =>
      (await import("#server/api/bing/oauth-start.get")).default,
    service: mocks.startBing,
  },
])("$name start", ({ start, service }) => {
  beforeEach(() => service.mockResolvedValue("https://consent.example/"));

  it.each([
    ["en", "en"],
    ["de", "de"],
    ["fr", undefined],
    ["/en", undefined],
    ["//evil.example", undefined],
    ["", undefined],
  ])("passes locale=%j on as %j", async (given, expected) => {
    const handler = await start();
    await call(handler, { projectCuid: "p1", locale: given });
    expect(service.mock.calls[0]![2]).toMatchObject({ locale: expected });
  });
});
