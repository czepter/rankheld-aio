import { describe, expect, it } from "vitest";

import { dropBuildStampedLastmods, isBuildStamped } from "../build-stamp";
import { isTransientKeyFileError } from "../hosts";

const at = (iso: string) => new Date(iso);
const many = (count: number, date: (i: number) => Date | null) =>
  Array.from({ length: count }, (_, i) => ({ lastmod: date(i) }));

describe("isBuildStamped", () => {
  it("is true when 90 % share one hour", () => {
    const entries = many(100, (i) =>
      i < 90
        ? at(`2026-12-01T10:${String(i % 60).padStart(2, "0")}:00Z`)
        : null,
    );
    expect(isBuildStamped(entries)).toBe(true);
  });

  it("is false just under 90 %", () => {
    const entries = many(100, (i) =>
      i < 89 ? at("2026-12-01T10:00:00Z") : at(`2026-11-${10 + (i % 15)}`),
    );
    expect(isBuildStamped(entries)).toBe(false);
  });

  it("is false when the dates spread over more than an hour", () => {
    const entries = many(100, (i) =>
      at(`2026-12-01T${String(i % 24).padStart(2, "0")}:00:00Z`),
    );
    expect(isBuildStamped(entries)).toBe(false);
  });

  it("is false for sitemaps too small to tell", () => {
    expect(isBuildStamped(many(9, () => at("2026-12-01T10:00:00Z")))).toBe(
      false,
    );
  });
});

describe("dropBuildStampedLastmods", () => {
  it("clears the dates of a stamped sitemap only", () => {
    const stamped = many(20, () => at("2026-12-01T10:00:00Z")).map((e) => ({
      ...e,
      sitemap: "built",
    }));
    const real = many(20, (i) => at(`2026-10-${(i % 28) + 1}`)).map((e) => ({
      ...e,
      sitemap: "real",
    }));

    const out = dropBuildStampedLastmods([...stamped, ...real]);

    expect(
      out.filter((e) => e.sitemap === "built").every((e) => e.lastmod === null),
    ).toBe(true);
    expect(
      out.filter((e) => e.sitemap === "real").every((e) => e.lastmod),
    ).toBe(true);
  });

  it("returns the entries unchanged when nothing is stamped", () => {
    const entries = many(20, (i) => at(`2026-10-${(i % 28) + 1}`));
    expect(dropBuildStampedLastmods(entries)).toBe(entries);
  });
});

describe("isTransientKeyFileError", () => {
  it.each(["timeout", "fetch_failed", "http_500", "http_503", "http_429"])(
    "treats %s as transient",
    (error) => expect(isTransientKeyFileError(error)).toBe(true),
  );

  it.each([
    "http_404",
    "http_403",
    "http_410",
    "key_mismatch",
    "not_text_plain",
    "too_large",
    "redirect_other_host",
    "too_many_redirects",
  ])("treats %s as the file being gone or wrong", (error) =>
    expect(isTransientKeyFileError(error)).toBe(false),
  );
});
