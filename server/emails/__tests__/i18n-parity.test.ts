import { describe, expect, it } from "vitest";

import { emailStrings } from "#server/emails/i18n";

// i18n/__tests__/locale-parity.test.ts covers the UI bundle only. The mail
// strings live in their own bundle (server/emails/i18n.ts), so they get their
// own check: the same blocks and keys in both locales, and every key with the
// same placeholders, so that `fmt` never prints a raw "{date}" in one language.

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("email strings", () => {
  it("have the same blocks and keys in de and en", () => {
    const shape = (locale: keyof typeof emailStrings) =>
      Object.fromEntries(
        Object.entries(emailStrings[locale]).map(([block, strings]) => [
          block,
          Object.keys(strings).sort(),
        ]),
      );
    expect(shape("en")).toEqual(shape("de"));
  });

  it("use the same placeholders in de and en", () => {
    for (const [block, strings] of Object.entries(emailStrings.de)) {
      const en = emailStrings.en[block as keyof typeof emailStrings.en];
      for (const [key, text] of Object.entries(strings)) {
        expect(
          placeholders((en as Record<string, string>)[key] ?? ""),
          `${block}.${key}`,
        ).toEqual(placeholders(text));
      }
    }
  });

  it("have no empty strings", () => {
    for (const locale of ["de", "en"] as const) {
      for (const [block, strings] of Object.entries(emailStrings[locale])) {
        for (const [key, text] of Object.entries(strings)) {
          expect(text.trim(), `${locale}.${block}.${key}`).not.toBe("");
        }
      }
    }
  });
});
