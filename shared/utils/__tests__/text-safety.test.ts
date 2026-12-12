import { describe, expect, it } from "vitest";

import { hasUnsafeText } from "../text-safety";

describe("hasUnsafeText", () => {
  it.each([
    "hotel",
    "über Straße",
    "日本語 キーワード",
    "emoji 😀 pair",
    "100% a_b",
    "",
  ])("accepts %j", (text) => {
    expect(hasUnsafeText(text)).toBe(false);
  });

  it.each([
    ["a\u0000b", "NUL"],
    ["a\u0001b", "C0 control"],
    ["a\tb", "tab"],
    ["a\nb", "line break"],
    ["a\u007fb", "DEL"],
    ["a\u0085b", "C1 control"],
    ["a\uD800b", "lone high surrogate"],
    ["a\uDC00b", "lone low surrogate"],
    ["trailing\uD83D", "high surrogate at the end"],
    ["\uDE00 starts low", "low surrogate at the start"],
  ])("refuses %j (%s)", (text) => {
    expect(hasUnsafeText(text)).toBe(true);
  });
});
