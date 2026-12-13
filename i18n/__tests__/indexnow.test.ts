import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";

const keys = (node: unknown, prefix = ""): string[] =>
  typeof node === "string"
    ? [prefix]
    : Object.entries(node as Record<string, unknown>).flatMap(([name, child]) =>
        keys(child, prefix ? `${prefix}.${name}` : name),
      );

describe("indexnow i18n namespace", () => {
  it("has parallel keys in de and en", () => {
    expect(keys(de.indexnow).sort()).toEqual(keys(en.indexnow).sort());
  });

  it("names every skip reason, error code and result the server can store", () => {
    expect(Object.keys(en.indexnow.reason).sort()).toEqual(
      ["foreign_host", "host_not_verified", "invalid_url"].sort(),
    );
    expect(Object.keys(en.indexnow.error).sort()).toEqual(
      [
        "bad_request",
        "key_invalid",
        "network_error",
        "no_verified_host",
        "rejected",
        "server_error",
        "timeout",
        "too_many_requests",
        "unexpected_redirect",
        "url_host_mismatch",
      ].sort(),
    );
    expect(Object.keys(en.indexnow.result).sort()).toEqual([
      "accepted",
      "failed",
      "rejected",
      "skipped",
    ]);
  });

  it("says in both languages that Google does not take part", () => {
    expect(en.indexnow.googleNote).toContain("Google");
    expect(de.indexnow.googleNote).toContain("Google");
  });
});
