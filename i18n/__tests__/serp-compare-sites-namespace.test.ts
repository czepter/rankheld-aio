import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

/** Dotted key -> sorted placeholders, for every leaf below `node`. */
function leaves(node: object, prefix = ""): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(node).flatMap(([key, value]) =>
      typeof value === "string"
        ? [[`${prefix}${key}`, (value.match(/\{\w+\}/g) ?? []).sort()]]
        : Object.entries(leaves(value as object, `${prefix}${key}.`)),
    ),
  );
}

describe("serp.compareSites i18n", () => {
  it("has the same keys and placeholders in de and en", () => {
    expect(leaves(en.serp.compareSites)).toEqual(leaves(de.serp.compareSites));
  });

  it("carries the German texts", () => {
    expect(de.serp.compareSites).toMatchObject({
      daysOwned: "Im Block an {x} von {y} Messtagen",
      latest: "Block auf Platz {block} · wir auf Platz {own}",
      latestAbsent: "Block auf Platz {block} · wir nicht enthalten",
      notPresent: "Kein Block auf der Seite",
      explainer:
        "Die Suchergebnisseite zeigt hier eine Liste vergleichbarer Anbieter. Ein Platz in dieser Liste ist kein Ranking und zählt nicht zur Position.",
      inBlock: "Im Block",
    });
  });

  it("carries the English texts", () => {
    expect(en.serp.compareSites).toMatchObject({
      daysOwned: "In the block on {x} of {y} measured days",
      latest: "Block at position {block} · us at {own}",
      latestAbsent: "Block at position {block} · we're not in it",
      notPresent: "No block on the page",
      explainer:
        "The results page shows a list of comparable providers here. A spot in this list is not a ranking and does not count towards the position.",
      inBlock: "In the block",
    });
  });

  it("names no search provider", () => {
    expect(
      JSON.stringify([de.serp.compareSites, en.serp.compareSites]),
    ).not.toMatch(/google/i);
  });
});
