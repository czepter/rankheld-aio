/* The detail pages' text, read through the real vue-i18n: counted messages
   choose the right form, both languages hold the same keys, and English shows
   no German. */
import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";
import { englishT, germanT } from "../../app/test/locale-t";
import { buildPageStatusTimeline } from "../../app/utils/project-page-status";
import { targetStatusSummary } from "../../app/utils/project-keyword-target-pages";
import { serpFeatureLabel } from "../../app/utils/serp-feature-labels";
import { sitemapSourceLabel } from "../../app/utils/sitemap-source";
import { translatedCountryOptions } from "../../app/utils/project-performance-filters";

function flatten(value: unknown, prefix = ""): [string, string][] {
  if (typeof value === "string") return [[prefix, value]];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe("detail locale keys", () => {
  it("keeps de and en in step, with the same number of plural forms", () => {
    const shape = (messages: unknown) =>
      flatten(messages)
        .map(([key, text]) => `${key} ${text.split(" | ").length}`)
        .sort();

    expect(shape(en.detail)).toEqual(shape(de.detail));
  });

  it("compiles every message", () => {
    for (const t of [germanT, englishT]) {
      for (const [key] of flatten(de.detail)) {
        expect(t(`detail.${key}`, {}, 2)).not.toBe(`detail.${key}`);
      }
    }
  });
});

/* Every counted message, with the name of the number it prints. */
const COUNTED: [key: string, name: string][] = [
  ["detail.competitor.rowCount", "count"],
  ["detail.competitor.pageFacts", "count"],
  ["detail.competitor.chips.overlap", "total"],
  ["detail.competitor.chartDaily", "count"],
  ["detail.competitor.chartWeekly", "count"],
  ["detail.competitor.gap.ahead", "places"],
  ["detail.competitor.gap.behind", "places"],
  ["detail.competitor.gap.tie", "places"],
  ["detail.keyword.facts.places", "count"],
  ["detail.keyword.pages.clicks", "clicks"],
  ["detail.group.clicks", "clicks"],
  ["detail.page.history.changes", "count"],
  ["detail.page.history.checks", "count"],
  ["detail.page.history.hiddenErrors", "count"],
  ["detail.page.history.hiddenChecks", "count"],
  ["detail.group.chips.ruleBased", "count"],
  ["detail.group.chartQueries", "count"],
  ["detail.pageGroup.chartPages", "count"],
  ["detail.rules.matches.queries", "count"],
  ["detail.rules.matches.pages", "count"],
  ["detail.ruleEditor.previewKeywords", "count"],
  ["detail.ruleEditor.previewPages", "count"],
  ["detail.noteModal.keywordCount", "count"],
  ["detail.noteModal.pageCount", "count"],
  ["detail.delta.points", "value"],
  ["serp.competitors.detail.duel.rivalOnly", "count"],
  ["serp.competitors.detail.duel.aheadPlaces", "count"],
  ["serp.competitors.detail.duel.behindPlaces", "count"],
  ["serp.competitors.detail.duel.aheadNote", "points"],
  ["serp.competitors.detail.duel.behindNote", "points"],
  ["serp.detail.snapshot.showAll", "count"],
  ["serp.detail.snapshot.featureBlock.itemCount", "count"],
  ["serp.groupDetail.setFrequencySuccess", "count"],
  ["costEstimate.operatorNote", "count"],
];

const PLURAL_AFTER_ONE =
  /(?<![\d.,])1 (?:\S+ )?(?:Keywords|Seiten|Plätze|Änderungen|Checks|Bedingungen|Klicks|Suchanfragen|Punkte|Ergebnisse|Einträge|keywords|pages|places|changes|checks|conditions|clicks|queries|points|results|entries)\b/;

describe.each([
  ["de", germanT, de],
  ["en", englishT, en],
] as const)("counted messages (%s)", (_locale, t, messages) => {
  const raw = new Map(flatten(messages));

  it.each(COUNTED)("%s chooses by the number", (key, name) => {
    const forms = raw.get(key)!.split(" | ");
    expect(forms).toHaveLength(2);
    const printed = (form: string, number: string) =>
      form.replace(`{${name}}`, number);
    const read = (count: number, number: string) =>
      t(key, { [name]: number }, count);
    const filled = (form: string, number: string) =>
      /* The other placeholders stay empty in both. */
      printed(form, number).replace(/\{\w+\}/g, "");

    expect(read(1, "1")).toBe(filled(forms[0]!, "1"));
    for (const [count, number] of [
      [0, "0"],
      [2, "2"],
      [1.5, "1,5"],
    ] as const) {
      expect(read(count, number)).toBe(filled(forms[1]!, number));
    }
    expect(read(1, "1")).not.toMatch(PLURAL_AFTER_ONE);
  });

  it("counts the chip nouns", () => {
    for (const key of [
      "detail.group.chips.queries",
      "detail.pageGroup.pages",
      "detail.serpGroup.keywords",
    ]) {
      const [one, many] = raw.get(key)!.split(" | ");
      expect([0, 1, 2].map((count) => t(key, undefined, count))).toEqual([
        many,
        one,
        many,
      ]);
    }
  });
});

describe("the day comparison", () => {
  it("names the average the server compares with", () => {
    expect(germanT("detail.day.againstWeek", { change: "+3" })).toBe(
      "+3 zum Ø der 7 Tage davor",
    );
    expect(englishT("detail.day.againstWeek", { change: "+3" })).toBe(
      "+3 vs. avg. of prior 7 days",
    );
  });
});

describe("labels built outside the templates", () => {
  it("follow the app's language", () => {
    const [entry] = buildPageStatusTimeline(englishT, [
      { checkedAt: "a", statusCode: null, errorMessage: "fetch failed" },
      { checkedAt: "b", statusCode: null, errorMessage: "fetch failed" },
      { checkedAt: "c", statusCode: null, errorMessage: "fetch failed" },
    ]);

    expect(entry).toMatchObject({
      label: "Rendering error",
      hiddenLabel: "2 identical errors hidden",
    });
    expect(targetStatusSummary(englishT, "mismatch", false)).toBe(
      "The target page does not rank right now",
    );
    expect(serpFeatureLabel(englishT, "images")).toBe("Images");
    expect(serpFeatureLabel(germanT, "images")).toBe("Bilder");
    expect(sitemapSourceLabel(englishT, { kind: "manual" })).toBe(
      "Added by you",
    );
    expect(sitemapSourceLabel(germanT, { kind: "manual" })).toBe(
      "Von dir hinzugefügt",
    );
    expect(sitemapSourceLabel(germanT, { kind: "robots" })).toBe(
      "In der robots.txt",
    );
    expect(
      sitemapSourceLabel(englishT, { kind: "path", ref: "/sitemap.xml" }),
    ).toBe("Found at /sitemap.xml");
    expect(
      sitemapSourceLabel(germanT, { kind: "index", ref: "sitemap.xml" }),
    ).toBe("Verweis aus sitemap.xml");
    expect(
      translatedCountryOptions(englishT).map((option) => option.label),
    ).toEqual(["All countries", "Germany", "Austria", "Switzerland", "USA"]);
  });

  it("have English text without umlauts under detail", () => {
    const german = flatten(en.detail).filter(([, text]) =>
      /[äöüÄÖÜß]/.test(text),
    );

    expect(german).toEqual([]);
  });
});
