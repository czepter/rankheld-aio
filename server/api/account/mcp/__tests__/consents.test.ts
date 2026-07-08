import { describe, expect, it, vi } from "vitest";

// `[id].delete.ts` is imported dynamically below, after the Nitro auto-import
// globals it references are stubbed. A static top-level import would run
// `defineEventHandler(...)` at module-evaluation time — before `vi.stubGlobal`
// calls, which ESM hoists static imports above — and throw
// `ReferenceError: defineEventHandler is not defined`. It also transitively
// imports `#server/db` and `#server/utils/auth`, both of which have
// import-time side effects (real Postgres client / Better Auth setup) that
// require env vars unavailable in this unit test, so those modules are
// mocked too.
vi.mock("#server/db", () => ({
  db: {},
}));

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(),
    },
  },
}));

async function loadConsentBelongsToUser() {
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("createError", (input: unknown) => {
    const error = new Error("http error");
    Object.assign(error, input);
    return error;
  });
  vi.stubGlobal("getRouterParam", () => undefined);

  const endpoint = await import("../consents/[id].delete");
  return endpoint.consentBelongsToUser;
}

describe("consentBelongsToUser", () => {
  it("returns true when the consent's userId matches the session user", async () => {
    const consentBelongsToUser = await loadConsentBelongsToUser();

    expect(consentBelongsToUser({ userId: "user_1" }, "user_1")).toBe(true);
  });

  it("returns false when the consent belongs to another user", async () => {
    const consentBelongsToUser = await loadConsentBelongsToUser();

    expect(consentBelongsToUser({ userId: "user_2" }, "user_1")).toBe(false);
  });

  it("returns false when no consent row was found", async () => {
    const consentBelongsToUser = await loadConsentBelongsToUser();

    expect(consentBelongsToUser(null, "user_1")).toBe(false);
  });
});
