import { describe, expect, it } from "vitest";

import {
  countPhrase,
  isBrandOnlyTitle,
  matchWords,
  mentions,
} from "~~/shared/utils/target-match";

describe("mentions", () => {
  it.each([
    ["Hochzeitsfotograf in Jena", "Hochzeitsfotograf"],
    ["Hochzeitsfotografie", "Hochzeitsfotograf"],
    ["Hochzeits-Fotograf", "Hochzeitsfotograf"],
    ["Fotograf für deine Hochzeit", "Hochzeit Fotograf"],
    ["MÜNCHEN entdecken", "münchen"],
  ])("finds it in %s", (text, phrase) => {
    expect(mentions(text, phrase)).toBe(true);
  });

  it.each([
    ["Hochzeitsfotograf", "Fotograf"],
    ["Innenstadt", "in"],
    ["Portraits in Jena", "Hochzeit"],
    ["Anything", ""],
  ])("does not find it in %s", (text, phrase) => {
    expect(mentions(text, phrase)).toBe(false);
  });
});

describe("countPhrase", () => {
  it("counts the words one after the other", () => {
    const words = matchWords(
      "Fotograf Jena. Dein Fotograf in Jena: Fotograf Jena!",
    );
    expect(countPhrase(words, "Fotograf Jena")).toBe(2);
    expect(countPhrase(words, "Fotograf")).toBe(3);
  });
});

describe("isBrandOnlyTitle", () => {
  const brand = ["Studio Sonnenschein", "Anna Berg"];

  it.each([
    "Studio Sonnenschein",
    "Anna Berg | Studio Sonnenschein",
    "Willkommen bei Studio Sonnenschein",
    "Startseite – Anna Berg",
  ])("says so of %s", (title) => {
    expect(isBrandOnlyTitle(title, brand)).toBe(true);
  });

  it.each([
    "Hochzeitsfotograf Jena | Studio Sonnenschein",
    "Willkommen",
    "Anna",
  ])("does not say so of %s", (title) => {
    expect(isBrandOnlyTitle(title, brand)).toBe(false);
  });
});
