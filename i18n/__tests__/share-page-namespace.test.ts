import { describe, expect, it } from "vitest";

import { ONPAGE_PROBLEM_TYPE_KEYS } from "../../shared/utils/onpage-problems";
import de from "../locales/de";
import en from "../locales/en";

function texts(value: object, prefix = ""): [string, string][] {
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === "string"
      ? [[prefix + key, child] as [string, string]]
      : texts(child as object, `${prefix}${key}.`),
  );
}

const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe("sharePage locale keys", () => {
  const german = new Map(texts(de.sharePage));
  const english = new Map(texts(en.sharePage));

  it("keeps de and en in step", () => {
    expect([...german.keys()].sort()).toEqual([...english.keys()].sort());
  });

  it("names every OnPage problem type", () => {
    for (const key of ONPAGE_PROBLEM_TYPE_KEYS) {
      expect(german.has(`problem.${key}`), key).toBe(true);
    }
  });

  it("has a text for every key, with the same placeholders", () => {
    for (const [key, text] of german) {
      expect(text.trim(), key).not.toBe("");
      expect(english.get(key)?.trim(), key).toBeTruthy();
      expect(holes(english.get(key)!), key).toEqual(holes(text));
    }
  });
});
