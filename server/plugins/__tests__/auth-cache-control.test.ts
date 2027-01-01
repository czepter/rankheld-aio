import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("04-auth-cache-control Nitro plugin", () => {
  const hooks = new Map<string, (event: unknown) => void>();

  beforeEach(async () => {
    vi.resetModules();
    hooks.clear();
    vi.stubGlobal("defineNitroPlugin", (fn: (app: unknown) => void) =>
      fn({
        hooks: {
          hook: (name: string, cb: (event: unknown) => void) =>
            hooks.set(name, cb),
        },
      }),
    );
    await import("../04-auth-cache-control");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function simulateRequest(path: string, initialCacheControl?: string) {
    const headers = new Map<string, string>();
    if (initialCacheControl) {
      headers.set("cache-control", initialCacheControl);
    }
    const event = {
      path,
      node: {
        res: {
          headersSent: false,
          getHeader: (name: string) => headers.get(name.toLowerCase()),
          setHeader: (name: string, value: string) => {
            headers.set(name.toLowerCase(), value);
          },
        },
      },
    };
    hooks.get("request")?.(event);
    hooks.get("beforeResponse")?.(event);
    return headers.get("cache-control");
  }

  it.each([
    "/dashboard",
    "/en/dashboard",
    "/onboarding",
    "/en/onboarding",
    "/account",
    "/account/security",
    "/en/account/mcp",
    "/project/proj_123/search-console?tab=queries",
    "/en/project/proj_123/settings",
    "/team",
    "/team/team_1",
    "/en/team/team_1",
    "/admin",
    "/admin/users",
    "/en/admin/settings",
    "/oauth-consent?client_id=abc",
    "/verify-email-pending",
    "/api/projects",
    "/api/projects/count",
    "/api/projects/proj_1/pages",
    "/api/account/mcp/keys",
    "/api/admin/users",
    "/api/teams",
    "/api/user/activity",
    "/api/auth/get-session",
    "/api/gsc/connections/1/sites",
    "/api/bing/connections/1/sites",
    "/api/analytics/providers",
    "/api/dataforseo/languages",
    "/api/mcp",
    "/api/invitations/accept",
  ])("sets private, no-store on authenticated route %s", (path) => {
    expect(simulateRequest(path)).toBe("private, no-store");
  });

  it.each([
    "/",
    "/en",
    "/login",
    "/en/login",
    "/register",
    "/en/register",
    "/forgot-password",
    "/en/forgot-password",
    "/reset-password",
    "/en/reset-password",
    "/verify-email",
    "/_nuxt/entry.abc123.js",
    "/_nuxt/style.def456.css",
    "/_fonts/hanken-grotesk.woff2",
    "/favicon.ico",
    "/favicon.svg",
    "/apple-touch-icon.png",
    "/robots.txt",
    "/api/registration",
    "/api/oauth/jwks",
    "/.well-known/oauth-authorization-server",
  ])("leaves public page or static asset %s cacheable", (path) => {
    expect(simulateRequest(path)).toBeUndefined();
  });

  it("preserves an existing no-store header without downgrading", () => {
    expect(simulateRequest("/api/oauth/token", "no-store")).toBe("no-store");
  });
});
