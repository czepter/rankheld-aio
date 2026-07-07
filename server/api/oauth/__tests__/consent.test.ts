import { describe, expect, it, vi } from "vitest";

// consent.post.ts relies on Nitro's ambient auto-imports (no explicit `h3`
// import), so — like keyword-target-page-endpoint.test.ts and
// page-detail-status-events.test.ts — the handler's globals are stubbed
// directly rather than via `vi.mock("h3")` (which only has an effect when
// the target module imports from the "h3" package itself). Static imports
// are hoisted above plain statements in ESM, so the stubs must be in place
// *before* the module is loaded — hence the dynamic `import()` below rather
// than a static top-level import.
vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
vi.stubGlobal("getHeader", vi.fn());
vi.stubGlobal("readBody", vi.fn());
vi.stubGlobal("setResponseStatus", vi.fn());
vi.stubGlobal("sendRedirect", vi.fn());
vi.stubGlobal("useRuntimeConfig", vi.fn());

const { originIsTrusted } = await import("#server/api/oauth/consent.post");

describe("originIsTrusted", () => {
  it("accepts a matching origin", () => {
    expect(
      originIsTrusted("https://aio.rankheld.de", "https://aio.rankheld.de"),
    ).toBe(true);
  });

  it("accepts a matching referer with a path", () => {
    expect(
      originIsTrusted(
        "https://aio.rankheld.de/oauth-consent?x=1",
        "https://aio.rankheld.de",
      ),
    ).toBe(true);
  });

  it("rejects a mismatched origin", () => {
    expect(originIsTrusted("https://evil.com", "https://aio.rankheld.de")).toBe(
      false,
    );
  });

  it("rejects a missing origin", () => {
    expect(originIsTrusted(undefined, "https://aio.rankheld.de")).toBe(false);
  });

  it("accepts 127.0.0.1 as the loopback equivalent of localhost", () => {
    expect(
      originIsTrusted("http://127.0.0.1:9999", "http://localhost:9999"),
    ).toBe(true);
  });

  it("accepts localhost as the loopback equivalent of 127.0.0.1", () => {
    expect(
      originIsTrusted("http://localhost:9999", "http://127.0.0.1:9999"),
    ).toBe(true);
  });

  it("rejects a genuinely different origin against a localhost expectation", () => {
    expect(
      originIsTrusted("https://evil.com", "http://localhost:9999"),
    ).toBe(false);
  });

  it("rejects a genuinely different origin against a 127.0.0.1 expectation", () => {
    expect(
      originIsTrusted("https://evil.com", "http://127.0.0.1:9999"),
    ).toBe(false);
  });
});
