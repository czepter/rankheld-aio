import { describe, expect, it, vi } from "vitest";

import { createBfcacheGuard } from "./auth-bfcache.client";

vi.mock("~/lib/auth-client", () => ({
  authClient: { getSession: vi.fn() },
}));

vi.hoisted(() => {
  vi.stubGlobal("defineNuxtPlugin", (fn: unknown) => fn);
});

describe("auth-bfcache.client", () => {
  it("hides DOM, clears data, and replaces location with /login when a protected page is restored from bfcache after logout", async () => {
    const visibilityCalls: string[] = [];
    const clearData = vi.fn();
    const replaceLocation = vi.fn();
    const reloadPage = vi.fn();

    const guard = createBfcacheGuard({
      getPathname: () => "/dashboard",
      getFullPath: () => "/dashboard?tab=overview",
      isProtectedRoute: () => true,
      setDocumentVisibility: (v) => visibilityCalls.push(v),
      getSession: async () => ({ data: null, error: null }),
      clearData,
      replaceLocation,
      reloadPage,
    });

    await guard({ persisted: true });

    expect(visibilityCalls).toEqual(["hidden"]);
    expect(clearData).toHaveBeenCalledTimes(1);
    expect(replaceLocation).toHaveBeenCalledWith(
      "/login?redirect=%2Fdashboard%3Ftab%3Doverview",
    );
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("uses /en/login for localized protected routes restored from bfcache", async () => {
    const replaceLocation = vi.fn();
    const guard = createBfcacheGuard({
      getPathname: () => "/en/account/security",
      getFullPath: () => "/en/account/security",
      isProtectedRoute: () => true,
      setDocumentVisibility: vi.fn(),
      getSession: async () => ({ data: null, error: null }),
      clearData: vi.fn(),
      replaceLocation,
      reloadPage: vi.fn(),
    });

    await guard({ persisted: true });

    expect(replaceLocation).toHaveBeenCalledWith(
      "/en/login?redirect=%2Fen%2Faccount%2Fsecurity",
    );
  });

  it("restores visibility when the user is still authenticated on bfcache restore", async () => {
    const visibilityCalls: string[] = [];
    const replaceLocation = vi.fn();

    const guard = createBfcacheGuard({
      getPathname: () => "/dashboard",
      getFullPath: () => "/dashboard",
      isProtectedRoute: () => true,
      setDocumentVisibility: (v) => visibilityCalls.push(v),
      getSession: async () => ({
        data: { session: { id: "s1" } },
        error: null,
      }),
      clearData: vi.fn(),
      replaceLocation,
      reloadPage: vi.fn(),
    });

    await guard({ persisted: true });

    expect(visibilityCalls).toEqual(["hidden", ""]);
    expect(replaceLocation).not.toHaveBeenCalled();
  });

  it("does nothing for non-persisted pageshow events or public pages", async () => {
    const getSession = vi.fn();
    const guard = createBfcacheGuard({
      getPathname: () => "/login",
      getFullPath: () => "/login",
      isProtectedRoute: () => false,
      setDocumentVisibility: vi.fn(),
      getSession,
      clearData: vi.fn(),
      replaceLocation: vi.fn(),
      reloadPage: vi.fn(),
    });

    await guard({ persisted: false });
    await guard({ persisted: true });

    expect(getSession).not.toHaveBeenCalled();
  });
});
