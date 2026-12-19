import { describe, expect, it, vi } from "vitest";

// Same setup as consents.test.ts: the endpoint module is imported after its
// Nitro globals exist and with the modules that open a database mocked away.
vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function loadNextConsentScope() {
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("createError", (input: unknown) =>
    Object.assign(new Error("http error"), input),
  );
  vi.stubGlobal("getRouterParam", () => undefined);

  return (await import("../consents/[id].patch")).nextConsentScope;
}

const editable = [
  "rankheld:project:read",
  "rankheld:analysis:read",
  "rankheld:keyword:write",
];

describe("nextConsentScope", () => {
  it("keeps the chosen scopes in canonical order", async () => {
    const nextConsentScope = await loadNextConsentScope();

    expect(
      nextConsentScope(
        ["rankheld:keyword:write", "rankheld:project:read"],
        "rankheld:project:read",
        editable,
      ),
    ).toBe("rankheld:project:read rankheld:keyword:write");
  });

  it("keeps offline_access when the consent had it, and does not add it", async () => {
    const nextConsentScope = await loadNextConsentScope();

    expect(
      nextConsentScope(
        ["rankheld:project:read"],
        "rankheld:project:read rankheld:analysis:read offline_access",
        editable,
      ),
    ).toBe("rankheld:project:read offline_access");
    expect(
      nextConsentScope(
        ["rankheld:project:read"],
        "rankheld:project:read",
        editable,
      ),
    ).toBe("rankheld:project:read");
  });

  it("rejects an empty choice, an unknown scope, a duplicate and a non-list", async () => {
    const nextConsentScope = await loadNextConsentScope();
    const current = "rankheld:project:read";

    expect(nextConsentScope([], current, editable)).toBeNull();
    expect(nextConsentScope(["rankheld:admin"], current, editable)).toBeNull();
    expect(nextConsentScope(["offline_access"], current, editable)).toBeNull();
    expect(
      nextConsentScope(
        ["rankheld:project:read", "rankheld:project:read"],
        current,
        editable,
      ),
    ).toBeNull();
    expect(nextConsentScope("rankheld:project:read", current, editable)).toBe(
      null,
    );
    expect(nextConsentScope([1], current, editable)).toBeNull();
    expect(nextConsentScope(undefined, current, editable)).toBeNull();
  });
});
