import { describe, expect, it } from "vitest";

import { buildCacheKey, canonicalJson } from "../cache-key";

describe("canonicalJson", () => {
  it("sorts object keys at every depth", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
      '{"a":{"c":3,"d":2},"b":1}',
    );
  });

  it("trims strings and drops undefined, keeps null and arrays in order", () => {
    expect(canonicalJson({ a: "  x ", b: undefined, c: null, d: [2, 1] })).toBe(
      '{"a":"x","c":null,"d":[2,1]}',
    );
  });
});

describe("buildCacheKey", () => {
  it("is the same for params that mean the same", () => {
    const a = buildCacheKey("dataforseo", "/v3/x", { k: "a ", n: 1 });
    const b = buildCacheKey("dataforseo", "/v3/x", { n: 1, k: "a" });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs by provider, endpoint and params", () => {
    const base = buildCacheKey("dataforseo", "/v3/x", { k: "a" });
    expect(buildCacheKey("other", "/v3/x", { k: "a" })).not.toBe(base);
    expect(buildCacheKey("dataforseo", "/v3/y", { k: "a" })).not.toBe(base);
    expect(buildCacheKey("dataforseo", "/v3/x", { k: "b" })).not.toBe(base);
  });
});
