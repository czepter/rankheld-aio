import { describe, expect, it } from "vitest";

import {
  localizedAppPath,
  parseOAuthLocale,
  withOAuthLocale,
} from "../oauth-locale";

describe("the language an OAuth sign-in returns in", () => {
  it("accepts only de and en", () => {
    expect(parseOAuthLocale("de")).toBe("de");
    expect(parseOAuthLocale("en")).toBe("en");
    for (const value of [
      "EN",
      "fr",
      "/en",
      "//evil.example",
      "",
      null,
      1,
      ["en"],
    ]) {
      expect(parseOAuthLocale(value)).toBeUndefined();
    }
  });

  it("prefixes English paths and leaves German ones alone", () => {
    expect(localizedAppPath("/dashboard?gsc=x", "en")).toBe(
      "/en/dashboard?gsc=x",
    );
    expect(localizedAppPath("/dashboard?gsc=x", "de")).toBe("/dashboard?gsc=x");
    expect(localizedAppPath("/dashboard", undefined)).toBe("/dashboard");
  });

  it("refuses a path that would leave the app", () => {
    expect(() => localizedAppPath("//evil.example", "en")).toThrow();
    expect(() => localizedAppPath("https://evil.example", undefined)).toThrow();
  });

  it("appends the current language to an oauth-start link", () => {
    expect(withOAuthLocale("/api/gsc/oauth-start?projectCuid=p", "en")).toBe(
      "/api/gsc/oauth-start?projectCuid=p&locale=en",
    );
    expect(withOAuthLocale("/api/gsc/oauth-start", "de")).toBe(
      "/api/gsc/oauth-start?locale=de",
    );
    expect(withOAuthLocale("/api/gsc/oauth-start?projectCuid=p", "fr")).toBe(
      "/api/gsc/oauth-start?projectCuid=p",
    );
  });
});
