import { describe, expect, it, vi } from "vitest";

const authHandlerMock = vi.fn();

vi.mock("~~/server/utils/auth", () => ({
  auth: { handler: (...args: unknown[]) => authHandlerMock(...args) },
}));

describe("server/api/auth/[...all] cache-control", () => {
  it("sets Cache-Control: private, no-store on /api/auth/get-session responses", async () => {
    vi.resetModules();
    vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
    vi.stubGlobal(
      "toWebRequest",
      () => new Request("http://localhost:9999/api/auth/get-session"),
    );

    authHandlerMock.mockResolvedValue(
      new Response(JSON.stringify({ session: null, user: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const { default: handler } = await import("../[...all]");
    const response = (await (handler as (event: unknown) => Promise<Response>)(
      {},
    )) as Response;

    expect(response.headers.get("cache-control")).toBe("private, no-store");
    vi.unstubAllGlobals();
  });
});
