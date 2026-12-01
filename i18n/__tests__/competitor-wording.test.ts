/* One word for competitors per language: "Wettbewerber" in German,
   "Competitors" in English. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

const texts = (node: unknown, key = ""): Array<[string, string]> =>
  typeof node === "string"
    ? [[key, node]]
    : Object.entries(node as Record<string, unknown>).flatMap(([name, child]) =>
        texts(child, key ? `${key}.${name}` : name),
      );

/* A placeholder such as {competitors} is a name in code, not a word. */
const offenders = (messages: unknown, word: RegExp) =>
  texts(messages).filter(([, text]) => word.test(text.replace(/\{\w+\}/g, "")));

describe("the word for competitors", () => {
  /* The nouns only: "konkurriert" says that two own pages compete. */
  it("is 'Wettbewerber' in every German message", () => {
    expect(offenders(de, /competitor|konkurren[tz]|mitbewerb|rivale/i)).toEqual(
      [],
    );
  });

  it("is 'competitor' in every English message", () => {
    expect(offenders(en, /wettbewerb|konkurr|rival/i)).toEqual([]);
  });

  /* German text that is not in the locale files. */
  it.each([
    "app/components/app/OverviewPositionCard.vue",
    "app/pages/project/[project]/serp-tracking/competitors/index.vue",
    "app/pages/project/[project]/serp-tracking/competitors/[competitor].vue",
    "shared/utils/project-performance-chart.ts",
    "server/emails/i18n.ts",
  ])("has no other German word for it in %s", (path) => {
    const source = readFileSync(path, "utf8");

    expect(source).not.toMatch(/Konkurren[tz]|Mitbewerb/i);
    expect(source).not.toMatch(
      /(den stärksten|kein) Competitor|Competitors (öffnen|auf SERP)|chartLabel: "Competitors"|title: "Competitors?"/,
    );
  });
});
