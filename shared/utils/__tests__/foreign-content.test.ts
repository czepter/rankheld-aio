import { describe, expect, it } from "vitest";

import {
  cleanForeignText,
  cleanOptionalText,
  isHttpUrl,
  safeExternalHref,
  truncateForDisplay,
} from "../foreign-content";

describe("cleanForeignText", () => {
  it("turns line breaks and tabs into a space and trims the edges", () => {
    expect(cleanForeignText("  a\r\nb\tc  ")).toBe("a  b c");
  });

  it("removes control characters and direction overrides", () => {
    expect(cleanForeignText("a\u0000b\u0007c‮d⁦e‏f؜g")).toBe("abcdefg");
  });

  it("replaces a lone surrogate and keeps a pair", () => {
    expect(cleanForeignText("a\uD800b")).toBe("a�b");
    expect(cleanForeignText("a\uDC00b")).toBe("a�b");
    expect(cleanForeignText("a😀b")).toBe("a😀b");
  });

  it("leaves markup as literal text", () => {
    const html = `<img src=x onerror="alert(1)"> <b>bold</b>`;
    expect(cleanForeignText(html)).toBe(html);
  });

  it("is idempotent", () => {
    const once = cleanForeignText("x\u0000\uD800\n‮y ");
    expect(cleanForeignText(once)).toBe(once);
  });
});

describe("cleanOptionalText", () => {
  it("is null for a missing, non-text or empty value", () => {
    expect(cleanOptionalText(undefined)).toBeNull();
    expect(cleanOptionalText(5)).toBeNull();
    expect(cleanOptionalText(" \u0000 ")).toBeNull();
    expect(cleanOptionalText("ok")).toBe("ok");
  });
});

describe("truncateForDisplay", () => {
  it("cuts at 200 characters by default and marks it", () => {
    const cut = truncateForDisplay("a".repeat(250));
    expect(cut.truncated).toBe(true);
    expect(Array.from(cut.text)).toHaveLength(201);
    expect(cut.text.endsWith("…")).toBe(true);
  });

  it("keeps a text at the limit", () => {
    expect(truncateForDisplay("a".repeat(200))).toEqual({
      text: "a".repeat(200),
      truncated: false,
    });
  });

  it("never cuts inside a surrogate pair", () => {
    const cut = truncateForDisplay("😀".repeat(10), 3);
    expect(cut.text).toBe("😀😀😀…");
  });
});

describe("safeExternalHref", () => {
  it("accepts http and https only", () => {
    expect(safeExternalHref("https://example.com/a?b=1")).toBe(
      "https://example.com/a?b=1",
    );
    expect(safeExternalHref("http://example.com")).toBe("http://example.com/");
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,<script>1</script>",
      "file:///etc/passwd",
      "ftp://example.com",
      "//example.com",
      "example.com",
      "https://",
      "https://exa mple.com",
      "https://example.com/\u0000x",
      "https://bank.example@evil.example/",
      "https://user:secret@example.com/",
      "https://example.com/a-very-long-addr…",
      "",
      null,
      undefined,
    ]) {
      expect(safeExternalHref(bad as string)).toBeNull();
      expect(isHttpUrl(bad as string)).toBe(false);
    }
  });
});
