import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

/** Every message below a node, keyed by its path. */
const messages = (node: object, prefix = ""): [string, string][] =>
  Object.entries(node).flatMap(([key, child]) =>
    typeof child === "string"
      ? [[`${prefix}${key}`, child] as [string, string]]
      : messages(child as object, `${prefix}${key}.`),
  );

const placeholders = (text: string) =>
  [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();

describe("serp overview texts", () => {
  it("has the same keys and placeholders in de and en", () => {
    const german = new Map(messages(de.serp.overview));
    const english = new Map(messages(en.serp.overview));

    expect([...german.keys()].sort()).toEqual([...english.keys()].sort());
    for (const [key, text] of german) {
      expect(placeholders(english.get(key)!), key).toEqual(placeholders(text));
    }
  });
});

describe("serp i18n namespace", () => {
  it("has parallel keys in de and en", () => {
    expect(de.serp).toBeDefined();
    expect(en.serp).toBeDefined();
    expect(Object.keys(de.serp).sort()).toEqual(Object.keys(en.serp).sort());
    expect(Object.keys(de.serp.rankings).sort()).toEqual(
      Object.keys(en.serp.rankings).sort(),
    );
    expect(Object.keys(de.serp.detail).sort()).toEqual(
      Object.keys(en.serp.detail).sort(),
    );
    expect(Object.keys(de.serp.trackDialog).sort()).toEqual(
      Object.keys(en.serp.trackDialog).sort(),
    );
    expect(Object.keys(de.serp.device).sort()).toEqual(
      Object.keys(en.serp.device).sort(),
    );
    expect(Object.keys(de.serp.rankings.columns).sort()).toEqual(
      Object.keys(en.serp.rankings.columns).sort(),
    );
    expect(Object.keys(de.serp.rankings.positionBuckets).sort()).toEqual(
      Object.keys(en.serp.rankings.positionBuckets).sort(),
    );
    expect(Object.keys(de.serp.detail.snapshot).sort()).toEqual(
      Object.keys(en.serp.detail.snapshot).sort(),
    );
    expect(Object.keys(de.serp.groups).sort()).toEqual(
      Object.keys(en.serp.groups).sort(),
    );
    expect(Object.keys(de.serp.groups.detail).sort()).toEqual(
      Object.keys(en.serp.groups.detail).sort(),
    );
    expect(Object.keys(de.serp.competitors).sort()).toEqual(
      Object.keys(en.serp.competitors).sort(),
    );
    expect(Object.keys(de.serp.competitors.columns).sort()).toEqual(
      Object.keys(en.serp.competitors.columns).sort(),
    );
    expect(Object.keys(de.serp.settings).sort()).toEqual(
      Object.keys(en.serp.settings).sort(),
    );
  });

  it("heads the competitor block column in both locales", () => {
    expect(de.serp.competitors.columns.compareSites).toBe(
      "Block „Weitere Websites“",
    );
    expect(en.serp.competitors.columns.compareSites).toBe(
      "“Similar sites” block",
    );
  });

  it("titles the compare_sites block in both locales", () => {
    expect(de.serp.features.compareSites).toBe("Weitere Websites");
    expect(en.serp.features.compareSites).toBe("Similar sites");
    expect(Object.keys(de.serp.features).sort()).toEqual(
      Object.keys(en.serp.features).sort(),
    );
  });
});
