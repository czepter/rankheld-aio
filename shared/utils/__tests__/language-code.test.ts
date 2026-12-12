import { describe, expect, it } from "vitest";

import { canonicalLanguageCode, sameLanguageCode } from "../language-code";

describe("canonicalLanguageCode", () => {
  it("keeps the provider's spelling of region and script", () => {
    expect(canonicalLanguageCode("zh-TW")).toBe("zh-TW");
    expect(canonicalLanguageCode("zh-tw")).toBe("zh-TW");
    expect(canonicalLanguageCode("ZH-CN")).toBe("zh-CN");
    expect(canonicalLanguageCode("sr-latn")).toBe("sr-Latn");
    expect(canonicalLanguageCode(" DE ")).toBe("de");
  });

  it("compares without regard to case", () => {
    expect(sameLanguageCode("zh-TW", "zh-tw")).toBe(true);
    expect(sameLanguageCode("zh-TW", "zh-CN")).toBe(false);
  });
});
