import { describe, expect, it } from "vitest";

import { canonicalPaaLanguageCode } from "../calls/serp";

describe("canonicalPaaLanguageCode", () => {
  it("keeps the region case the provider knows", () => {
    expect(canonicalPaaLanguageCode("zh-TW")).toBe("zh-TW");
    expect(canonicalPaaLanguageCode("ZH-tw")).toBe("zh-TW");
    expect(canonicalPaaLanguageCode(" pt_br ")).toBe("pt-BR");
    expect(canonicalPaaLanguageCode("DE")).toBe("de");
    expect(canonicalPaaLanguageCode("zh-hant-TW")).toBe("zh-Hant-TW");
  });
});
