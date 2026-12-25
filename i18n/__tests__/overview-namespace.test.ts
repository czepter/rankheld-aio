import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

/* RANKH-122: the texts of the property overview and of the account security
   and session pages. */

/** Every message below a node, keyed by its path. */
const messages = (node: object, prefix = ""): [string, string][] =>
  Object.entries(node).flatMap(([key, child]) =>
    typeof child === "string"
      ? [[`${prefix}${key}`, child] as [string, string]]
      : messages(child as object, `${prefix}${key}.`),
  );

const placeholders = (text: string) =>
  [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();

const NODES: Array<[string, object, object]> = [
  ["overview", de.overview, en.overview],
  ["noteKind", de.noteKind, en.noteKind],
  ["account.security", de.account.security, en.account.security],
  ["account.sessions", de.account.sessions, en.account.sessions],
];

describe("overview and account page texts", () => {
  for (const [name, german, english] of NODES) {
    it(`has the same keys and placeholders in de and en: ${name}`, () => {
      const deMessages = new Map(messages(german));
      const enMessages = new Map(messages(english));

      expect([...deMessages.keys()].sort()).toEqual(
        [...enMessages.keys()].sort(),
      );
      for (const [key, text] of deMessages) {
        expect(placeholders(enMessages.get(key)!), key).toEqual(
          placeholders(text),
        );
        /* Both forms of a plural, or neither. */
        expect(enMessages.get(key)!.split(" | ").length, key).toBe(
          text.split(" | ").length,
        );
      }
    });
  }
});

describe("de and en locale files", () => {
  it("have the same keys", () => {
    const german = messages(de).map(([key]) => key);
    const english = new Set(messages(en).map(([key]) => key));
    const onlyGerman = german.filter((key) => !english.has(key));
    const onlyEnglish = [...english].filter((key) => !german.includes(key));

    expect({ onlyGerman, onlyEnglish }).toEqual({
      onlyGerman: [],
      onlyEnglish: [],
    });
  });
});
