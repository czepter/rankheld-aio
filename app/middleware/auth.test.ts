import { afterEach, describe, expect, it, vi } from "vitest";

// The weekly report links to a settings card (RANKH-150). Signed out, the path
// and its query have to reach `redirect`, which /login goes on to.

vi.mock("~/lib/auth-client", () => ({
  authClient: { getSession: async () => ({ data: null }) },
}));

afterEach(() => vi.unstubAllGlobals());

describe("auth middleware, signed out", () => {
  it.each([
    ["", "/project/proj_1/settings/project?section=weekly-report"],
    ["/en", "/en/project/proj_1/settings/project?section=weekly-report"],
    // RANKH-149: the rankings link of the English mail keeps its week.
    [
      "/en",
      "/en/project/proj_1/serp-tracking?startDate=2026-12-14&endDate=2026-12-20&compare=previous",
    ],
    ["/en", "/en/project/proj_1/recommendations"],
    // RANKH-151: where the links of the other English mails lead.
    ["/en", "/en/invite/abc_DEF-123"],
    ["/en", "/en/admin/settings"],
    ["/en", "/en/project/proj_1/settings/search-console"],
    ["/en", "/en/project/proj_1/settings/search-console?source=bing"],
  ])("keeps the path and query (prefix %j)", async (prefix, fullPath) => {
    vi.stubGlobal("defineNuxtRouteMiddleware", (handler: unknown) => handler);
    vi.stubGlobal("isVisualPrototypeMode", () => false);
    // The browser: no request being rendered, so the session is asked over HTTP
    // (mocked above).
    vi.stubGlobal("useRequestEvent", () => undefined);
    vi.stubGlobal("useLocalePath", () => (path: string) => `${prefix}${path}`);
    vi.stubGlobal("navigateTo", (to: string) => to);
    const { default: middleware } = await import("./auth");

    const target = (await (
      middleware as unknown as (to: object) => Promise<string>
    )({ fullPath, path: fullPath.split("?")[0], query: {} })) as string;

    const login = new URL(target, "https://aio.example.com");
    expect(login.pathname).toBe(`${prefix}/login`);
    expect(login.searchParams.get("redirect")).toBe(fullPath);
  });
});
