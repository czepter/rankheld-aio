import { describe, expect, it, vi } from "vitest";

// authorize.get.ts relies on Nitro's ambient auto-imports (`defineEventHandler`,
// `getQuery`, `sendRedirect`, etc. — no explicit `h3` import), so — like
// consent.test.ts and consents.test.ts — the handler's globals are stubbed
// directly rather than via `vi.mock("h3")`. Static imports are hoisted above
// plain statements in ESM, so the stubs must be in place *before* the module
// is loaded — hence the dynamic `import()` below rather than a static
// top-level import.
vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
vi.stubGlobal("getQuery", vi.fn());
vi.stubGlobal("getRequestURL", vi.fn());
vi.stubGlobal("sendRedirect", vi.fn());
vi.stubGlobal("setResponseStatus", vi.fn());
vi.stubGlobal("useRuntimeConfig", vi.fn());

const { consentCoversScope } = await import("#server/api/oauth/authorize.get");

describe("consentCoversScope", () => {
  it("does not cover a request that adds a scope beyond what was granted", () => {
    expect(
      consentCoversScope(
        "rankheld:project:read",
        "rankheld:project:read rankheld:annotation:write",
      ),
    ).toBe(false);
  });

  it("covers a narrower request than what was granted", () => {
    expect(
      consentCoversScope(
        "rankheld:project:read rankheld:annotation:write",
        "rankheld:project:read",
      ),
    ).toBe(true);
  });

  it("covers an exact match", () => {
    expect(
      consentCoversScope(
        "rankheld:project:read rankheld:annotation:write",
        "rankheld:project:read rankheld:annotation:write",
      ),
    ).toBe(true);
  });

  it("does not cover a completely disjoint scope", () => {
    expect(
      consentCoversScope("rankheld:project:read", "rankheld:annotation:write"),
    ).toBe(false);
  });

  it("treats an empty requested scope as trivially covered", () => {
    expect(consentCoversScope("rankheld:project:read", "")).toBe(true);
  });
});
