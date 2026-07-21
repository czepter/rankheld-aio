import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

const REQUIRED_KEYS = [
  "title",
  "columns.keyword",
  "columns.position",
  "columns.change",
  "columns.volume",
  "columns.features",
  "columns.device",
  "columns.targetPage",
  "columns.status",
  "columns.actions",
  "searchPlaceholder",
  "targetPagePlaceholder",
  "deactivate",
  "reactivate",
  "inactiveSectionTitle",
  "empty",
] as const;

function get(obj: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (acc, key) =>
        acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined,
      obj,
    );
}

describe("serp.keywordsPage i18n keys", () => {
  for (const key of REQUIRED_KEYS) {
    it(`de and en both define serp.keywordsPage.${key}`, () => {
      expect(get(de, `serp.keywordsPage.${key}`)).toBeTypeOf("string");
      expect(get(en, `serp.keywordsPage.${key}`)).toBeTypeOf("string");
    });
  }
});
