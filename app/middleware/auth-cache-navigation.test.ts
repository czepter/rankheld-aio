import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getSessionMock = vi.fn();
const signOutMock = vi.fn();
const useSessionMock = vi.fn();

vi.mock("~/lib/auth-client", () => ({
  authClient: {
    getSession: (...args: unknown[]) => getSessionMock(...args),
    signOut: (...args: unknown[]) => signOutMock(...args),
    useSession: () => useSessionMock(),
  },
}));

describe("authenticated page caching, client navigation and sign-out", () => {
  let responseHeaders: Record<string, string>;
  let clearNuxtDataMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    responseHeaders = {};
    getSessionMock.mockReset();
    signOutMock.mockReset();
    useSessionMock.mockReturnValue({ value: { data: null, isPending: false } });
    clearNuxtDataMock = vi.fn();

    vi.stubGlobal("defineNuxtRouteMiddleware", (fn: unknown) => fn);
    vi.stubGlobal("isVisualPrototypeMode", () => false);
    vi.stubGlobal("useLocalePath", () => (path: string) => path);
    vi.stubGlobal("navigateTo", (to: string) => to);
    vi.stubGlobal("createError", (opts: Record<string, unknown>) =>
      Object.assign(new Error(String(opts.statusMessage)), opts),
    );
    vi.stubGlobal("$fetch", async () => ({ count: 1 }));
    vi.stubGlobal("useRequestHeaders", () => ({}));
    vi.stubGlobal("clearNuxtData", clearNuxtDataMock);
    vi.stubGlobal("computed", (fn: () => unknown) => ({
      get value() {
        return fn();
      },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sets Cache-Control: private, no-store on SSR authenticated pages in auth middleware", async () => {
    const fakeEvent = {
      context: {
        loadSession: async () => ({
          session: { id: "s1" },
          user: { id: "u1", emailVerified: true, role: "user" },
        }),
      },
      node: {
        res: {
          setHeader: (name: string, value: string) => {
            responseHeaders[name.toLowerCase()] = value;
          },
          getHeader: (name: string) => responseHeaders[name.toLowerCase()],
        },
      },
    };
    vi.stubGlobal("useRequestEvent", () => fakeEvent);

    const { default: authMiddleware } = await import("./auth");
    await (authMiddleware as (to: object) => Promise<unknown>)({
      fullPath: "/dashboard",
      path: "/dashboard",
      query: {},
    });

    expect(responseHeaders["cache-control"]).toBe("private, no-store");
  });

  it("sets Cache-Control: private, no-store on SSR admin pages in admin middleware", async () => {
    const fakeEvent = {
      context: {
        loadSession: async () => ({
          session: { id: "s1" },
          user: { id: "u1", emailVerified: true, role: "admin" },
        }),
      },
      node: {
        res: {
          setHeader: (name: string, value: string) => {
            responseHeaders[name.toLowerCase()] = value;
          },
          getHeader: (name: string) => responseHeaders[name.toLowerCase()],
        },
      },
    };
    vi.stubGlobal("useRequestEvent", () => fakeEvent);

    const { default: adminMiddleware } = await import("./admin");
    await (adminMiddleware as (to: object) => Promise<unknown>)({
      fullPath: "/admin",
      path: "/admin",
      query: {},
    });

    expect(responseHeaders["cache-control"]).toBe("private, no-store");
  });

  it("disables HTTP caching when checking the session in the browser (client-side Back navigation)", async () => {
    vi.stubGlobal("useRequestEvent", () => undefined);
    getSessionMock.mockResolvedValue({ data: null, error: null });

    const { useSessionCheck } = await import("~/composables/useSessionCheck");
    const check = useSessionCheck();
    await check();

    expect(getSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        fetchOptions: expect.objectContaining({ cache: "no-store" }),
      }),
    );
  });

  it("clears cached Nuxt data on signOut", async () => {
    signOutMock.mockResolvedValue({ data: { success: true }, error: null });

    const { useAuth } = await import("~/composables/useAuth");
    const { signOut } = useAuth();
    await signOut();

    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(clearNuxtDataMock).toHaveBeenCalledTimes(1);
  });
});
