import { describe, expect, it } from "vitest";

import { lockTtlSecondsFor } from "../cache";
import { toJsonbSafe } from "../jsonb-safe";

describe("toJsonbSafe", () => {
  it("drops NUL and replaces a lone surrogate, in values and keys, at any depth", () => {
    const dirty = {
      "k\u0000ey": ["a\u0000b", { t: "x\ud800y", ok: 1, n: null, f: false }],
    };
    expect(toJsonbSafe(dirty)).toEqual({
      key: ["ab", { t: "x�y", ok: 1, n: null, f: false }],
    });
  });

  it("keeps valid text, including a surrogate pair", () => {
    const clean = { title: "Hochzeit 😀 ä", list: ["😀"] };
    expect(toJsonbSafe(clean)).toEqual(clean);
  });

  it("replaces a low surrogate that stands alone", () => {
    expect(toJsonbSafe("a\ude00b")).toBe("a�b");
  });
});

describe("lockTtlSecondsFor", () => {
  it("never goes below the minimum and always covers the call plus a margin", () => {
    expect(lockTtlSecondsFor(1_000)).toBe(60);
    expect(lockTtlSecondsFor(60_000)).toBe(90);
    expect(lockTtlSecondsFor(120_000)).toBe(150);
  });
});
