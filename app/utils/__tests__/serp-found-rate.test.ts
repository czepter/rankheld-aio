import { describe, expect, it } from "vitest";

import de from "../../../i18n/locales/de";
import en from "../../../i18n/locales/en";
import { serpFoundRateCaption } from "../serp-found-rate";

// Resolves keys against the real message objects, so these tests pin the
// wording a reader actually sees.
function translator(messages: unknown) {
  return (key: string, params: Record<string, number> = {}) => {
    const message = key
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        messages,
      );
    if (typeof message !== "string") throw new Error(`Missing message: ${key}`);
    return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
      String(params[name] ?? placeholder),
    );
  };
}

const caption = (measuredDays: number, foundDays: number, messages = de) =>
  serpFoundRateCaption({ measuredDays, foundDays }, translator(messages));

describe("serpFoundRateCaption", () => {
  it("has no caption when nothing was measured", () => {
    expect(caption(0, 0)).toBeUndefined();
  });

  it.each([
    [14, 0, "Gefunden an 0 von 14 Messtagen"],
    [14, 1, "Gefunden an 1 von 14 Messtagen · wenige Funde"],
    [14, 2, "Gefunden an 2 von 14 Messtagen · wenige Funde"],
    [14, 4, "Gefunden an 4 von 14 Messtagen · wenige Funde"],
    [14, 5, "Gefunden an 5 von 14 Messtagen"],
    [14, 13, "Gefunden an 13 von 14 Messtagen"],
    // The threshold is the number of finds, not their share of the days.
    [365, 4, "Gefunden an 4 von 365 Messtagen · wenige Funde"],
    [365, 5, "Gefunden an 5 von 365 Messtagen"],
    [4, 4, "Gefunden an 4 von 4 Messtagen · wenige Funde"],
    [1, 1, "Gefunden an 1 von 1 Messtagen · wenige Funde"],
  ])("%i measured, %i found (de)", (measuredDays, foundDays, expected) => {
    expect(caption(measuredDays, foundDays)).toBe(expected);
  });

  it.each([
    [14, 2, "Found on 2 of 14 measured days · few finds"],
    [14, 13, "Found on 13 of 14 measured days"],
  ])("%i measured, %i found (en)", (measuredDays, foundDays, expected) => {
    expect(caption(measuredDays, foundDays, en)).toBe(expected);
  });
});
