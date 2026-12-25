import { describe, expect, it } from "vitest";

import { isLinked, isMentioned } from "../detection";

const mentioned = (
  text: string,
  brandName = "Müller",
  brandVariants: string[] = [],
  domain = "example.de",
) => isMentioned(text, { brandName, brandVariants, domain });

describe("isMentioned", () => {
  it.each([
    "Die Firma Müller ist bekannt.",
    "Empfohlen wird Müller-Bau, seit Jahren.",
    "Ein guter Anbieter (Müller) in Jena",
    "MÜLLER.",
    "müller",
    "„Müller“ und andere",
    "Müller's Angebot",
  ])("finds the name in %j", (text) => {
    expect(mentioned(text)).toBe(true);
  });

  it.each([
    "Die Müllerbau GmbH",
    "Herr Obermüller",
    "Müller2 ist etwas anderes",
    "Muller ohne Umlaut",
    "",
  ])("does not find the name in %j", (text) => {
    expect(mentioned(text)).toBe(false);
  });

  it("keeps umlauts apart from their base letters", () => {
    expect(mentioned("Die Backer Werke", "Bäcker")).toBe(false);
    expect(mentioned("Die Bäcker Werke", "Backer")).toBe(false);
  });

  it("reads decomposed and composed characters as the same", () => {
    expect(mentioned("Mu\u0308ller", "Müller")).toBe(true);
    expect(mentioned("Müller", "Mu\u0308ller")).toBe(true);
    // A combining mark after the name makes it another word.
    expect(mentioned("Rene\u0301", "Rene")).toBe(false);
  });

  it("matches several words over any white space", () => {
    expect(mentioned("MÜLLER BAU.", "Müller Bau")).toBe(true);
    expect(mentioned("(müller\n  bau)", "Müller Bau")).toBe(true);
    expect(mentioned("müllerbau", "Müller Bau")).toBe(false);
  });

  it("finds a variant and ignores blank ones", () => {
    expect(mentioned("Die MB GmbH baut.", "Müller", ["MB GmbH"])).toBe(true);
    expect(mentioned("Nichts davon", "Müller", ["", "  "])).toBe(false);
  });

  it("treats special characters of a name literally", () => {
    expect(mentioned("Wir nutzen C++ täglich", "C++")).toBe(true);
    expect(mentioned("Die A.B. (Berlin) AG", "A.B. (Berlin)")).toBe(true);
    expect(mentioned("Die AxB Berlin AG", "A.B")).toBe(false);
    expect(mentioned("Müller-Bau / Co.", "Müller-Bau / Co")).toBe(true);
  });

  it.each([
    "Mehr auf example.de.",
    "Siehe www.example.de/angebot",
    "Der Shop: shop.example.de",
    "EXAMPLE.DE, sehr gut",
  ])("finds the domain in %j", (text) => {
    expect(mentioned(text)).toBe(true);
  });

  it.each([
    "Siehe notexample.de",
    "Siehe example.de.evil.com",
    "Siehe example.dev",
    "Siehe my-example.de",
  ])("does not take %j for the domain", (text) => {
    expect(mentioned(text)).toBe(false);
  });

  it("finds an internationalised domain in both spellings", () => {
    const domain = "xn--mller-kva.de";
    expect(mentioned("auf müller.de", "Zzz", [], domain)).toBe(true);
    expect(mentioned("auf xn--mller-kva.de", "Zzz", [], domain)).toBe(true);
  });
});

describe("isLinked", () => {
  it.each([
    "https://example.de",
    "http://www.EXAMPLE.de/a?b=1",
    "https://shop.example.de/x",
    "https://example.de./x",
  ])("takes %s", (url) => {
    expect(isLinked([url], "example.de")).toBe(true);
  });

  it.each([
    "https://notexample.de",
    "https://example.de.evil.com",
    "https://evil.com/?u=https://example.de",
    "https://example.de@evil.com/",
    "not a url",
  ])("does not take %s", (url) => {
    expect(isLinked([url], "example.de")).toBe(false);
  });

  it("compares internationalised hosts in one form", () => {
    expect(isLinked(["https://müller.de/a"], "xn--mller-kva.de")).toBe(true);
    expect(isLinked(["https://xn--mller-kva.de/"], "müller.de")).toBe(true);
  });

  it("links nothing without a domain or URL", () => {
    expect(isLinked(["https://example.de"], "")).toBe(false);
    expect(isLinked([], "example.de")).toBe(false);
  });
});
