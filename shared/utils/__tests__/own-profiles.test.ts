import { describe, expect, it } from "vitest";
import {
  findOwnProfile,
  normalizeOwnProfileUrl,
  normalizeOwnProfileUrls,
  ownProfileLabel,
  urlMatchesOwnProfile,
} from "../own-profiles";

describe("normalizeOwnProfileUrl", () => {
  it.each([
    ["https://www.instagram.com/50mmfreunde/", "instagram.com/50mmfreunde"],
    ["instagram.com/50mmfreunde", "instagram.com/50mmfreunde"],
    ["HTTP://M.Facebook.com/Brand/?ref=x#top", "facebook.com/Brand"],
    ["https://www.youtube.com/@Brand///", "youtube.com/@Brand"],
    ["  https://x.com/brand?lang=de  ", "x.com/brand"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeOwnProfileUrl(input)).toBe(expected);
  });

  it("rejects a whole domain without a path segment", () => {
    expect(normalizeOwnProfileUrl("https://instagram.com")).toBeNull();
    expect(normalizeOwnProfileUrl("https://instagram.com/")).toBeNull();
    expect(normalizeOwnProfileUrl("instagram.com/?x=1")).toBeNull();
  });

  it("rejects the project's own domain, subdomains included", () => {
    expect(normalizeOwnProfileUrl("https://www.acme.de/about", "acme.de")).toBe(
      null,
    );
    expect(normalizeOwnProfileUrl("https://shop.acme.de/x", "acme.de")).toBe(
      null,
    );
    expect(normalizeOwnProfileUrl("https://notacme.de/x", "acme.de")).toBe(
      "notacme.de/x",
    );
  });

  it("rejects garbage", () => {
    expect(normalizeOwnProfileUrl("")).toBeNull();
    expect(normalizeOwnProfileUrl("not a url")).toBeNull();
    expect(normalizeOwnProfileUrl("ftp://instagram.com/x")).toBeNull();
  });
});

describe("normalizeOwnProfileUrls", () => {
  it("drops unusable entries and dedupes", () => {
    expect(
      normalizeOwnProfileUrls(
        [
          "https://www.instagram.com/brand/",
          "instagram.com/brand",
          "https://instagram.com",
          "https://acme.de/x",
          "facebook.com/brand",
        ],
        "acme.de",
      ),
    ).toEqual(["instagram.com/brand", "facebook.com/brand"]);
  });
});

describe("urlMatchesOwnProfile", () => {
  const profile = "instagram.com/50mmfreunde";

  it("matches the profile and anything below it", () => {
    expect(
      urlMatchesOwnProfile("https://www.instagram.com/50mmfreunde/", profile),
    ).toBe(true);
    expect(
      urlMatchesOwnProfile("https://instagram.com/50mmfreunde/p/x", profile),
    ).toBe(true);
    expect(
      urlMatchesOwnProfile("https://instagram.com/50mmfreunde?hl=de", profile),
    ).toBe(true);
  });

  it("does not match a longer sibling or another host", () => {
    expect(
      urlMatchesOwnProfile("https://instagram.com/50mmfreunde2", profile),
    ).toBe(false);
    expect(
      urlMatchesOwnProfile("https://facebook.com/50mmfreunde", profile),
    ).toBe(false);
    expect(urlMatchesOwnProfile("https://instagram.com/", profile)).toBe(false);
  });

  it("findOwnProfile returns the matching profile", () => {
    expect(
      findOwnProfile("https://facebook.com/b/photos", [
        profile,
        "facebook.com/b",
      ]),
    ).toBe("facebook.com/b");
    expect(findOwnProfile("https://example.com/x", [profile])).toBeNull();
  });
});

describe("ownProfileLabel", () => {
  it.each([
    ["instagram.com/a", "Instagram"],
    ["facebook.com/a", "Facebook"],
    ["pinterest.com/a", "Pinterest"],
    ["youtube.com/@a", "YouTube"],
    ["linkedin.com/company/a", "LinkedIn"],
    ["tiktok.com/@a", "TikTok"],
    ["x.com/a", "X"],
    ["twitter.com/a", "X"],
    ["xing.com/companies/a", "Xing"],
    ["pinterest.de/a", "Pinterest"],
    ["de.linkedin.com/in/a", "LinkedIn"],
    ["example.org/a", "example.org"],
  ])("%s -> %s", (profile, label) => {
    expect(ownProfileLabel(profile)).toBe(label);
  });
});
