import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

const LOCALES_DIR = resolve(import.meta.dirname, "../locales");

/** Collects every leaf path below a locale node in declaration order. */
const collectKeyTree = (node: unknown, prefix = ""): string[] => {
  if (Array.isArray(node)) {
    return node.flatMap((item, index) =>
      collectKeyTree(item, `${prefix}${index}.`),
    );
  }
  if (node !== null && typeof node === "object") {
    return Object.entries(node).flatMap(([key, child]) =>
      collectKeyTree(child, `${prefix}${key}.`),
    );
  }
  return [prefix.slice(0, -1)];
};

describe("i18n locale barrels and domain modules", () => {
  it("keeps de.ts and en.ts as compact barrels (< 150 lines)", () => {
    for (const file of ["de.ts", "en.ts"]) {
      const lines = readFileSync(resolve(LOCALES_DIR, file), "utf8").split(
        "\n",
      ).length;
      expect(lines, file).toBeLessThan(150);
    }
  });

  it("keeps identical mirror domain module files under de/ and en/", () => {
    const deFiles = readdirSync(resolve(LOCALES_DIR, "de"))
      .filter((f) => f.endsWith(".ts"))
      .sort();
    const enFiles = readdirSync(resolve(LOCALES_DIR, "en"))
      .filter((f) => f.endsWith(".ts"))
      .sort();

    expect(deFiles.length).toBeGreaterThan(0);
    expect(deFiles).toEqual(enFiles);
  });

  it("has identical top-level and nested key trees in de and en", () => {
    expect(Object.keys(de)).toEqual(Object.keys(en));
    expect(collectKeyTree(de)).toEqual(collectKeyTree(en));
  });

  it("has no duplicate top-level keys across domain modules", async () => {
    const files = readdirSync(resolve(LOCALES_DIR, "de"))
      .filter((f) => f.endsWith(".ts"))
      .sort();

    for (const lang of ["de", "en"] as const) {
      const seen = new Set<string>();
      for (const file of files) {
        const base = file.replace(/\.ts$/, "");
        const mod = (await import(`../locales/${lang}/${base}.ts`)) as {
          default: Record<string, unknown>;
        };
        for (const key of Object.keys(mod.default)) {
          expect(
            seen.has(key),
            `Duplicate key "${key}" in ${lang}/${file}`,
          ).toBe(false);
          seen.add(key);
        }
      }
      expect(seen.size).toBe(Object.keys(lang === "de" ? de : en).length);
    }
  });
});
