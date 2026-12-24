/**
 * RANKH-134: the recommendation "left the top 10" names no position past the
 * depth that was measured.
 */
import { describe, expect, it } from "vitest";

import { ruleParams } from "~/utils/recommendations";
import de from "../../../../i18n/locales/de";
import en from "../../../../i18n/locales/en";

import { evaluateRules, type RuleFacts } from "../rules";
import type { RecommendationRule } from "~~/shared/types/recommendations";

const none = {
  count: 0,
  clicks: 0,
  clientErrors: 0,
  serverErrors: 0,
  exampleUrl: null,
  exampleClicks: null,
};

const facts = (
  measurementDepth: number,
  rankStates: RuleFacts["rankStates"],
): RuleFacts => ({
  hasClicks: true,
  httpErrors: none,
  noindexWithTraffic: none,
  canonicalElsewhere: none,
  rankStates,
  measurementDepth,
  auditCritical: null,
  notInSitemap: { count: 0, exampleUrl: null },
  queriesWithoutTarget: { count: 0, example: null },
  untrackedTopQueries: [],
});

const state = (
  extra: Partial<RuleFacts["rankStates"][number]>,
): RuleFacts["rankStates"][number] => ({
  keyword: "k",
  measuredAt: "2026-12-20",
  rank: null,
  previousRank: 4,
  rankKnown: true,
  ...extra,
});

const rule = (result: ReturnType<typeof evaluateRules>) =>
  result.fix.find((entry) => entry.key === "fix-left-top-10") ?? null;

/* The sentence as the recommendations page writes it. */
const sentence = (
  messages: typeof de | typeof en,
  locale: string,
  found: NonNullable<ReturnType<typeof rule>>,
) => {
  const text = (
    messages.recommendations.rules as Record<string, { sentence: string }>
  )["fix-left-top-10"]!.sentence;
  const params = ruleParams(found as unknown as RecommendationRule, locale);
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]));
};

const DEPTHS = [10, 20, 30, 50, 100] as const;

describe("left the top 10, at every measurement depth", () => {
  for (const depth of DEPTHS) {
    describe(`depth ${depth}`, () => {
      it("names the position the keyword was found at", () => {
        /* A depth of 10 cannot find a position past 10. */
        const at = depth === 10 ? null : depth;
        const found = rule(
          evaluateRules(
            facts(depth, [state({ rank: at, checkedDepth: depth })]),
          ),
        )!;
        const to = at ?? `${depth}+`;
        expect(found.params).toMatchObject({ from: 4, to });
        expect(sentence(de, "de", found)).toBe(
          `k: Rang 4 → ${to} seit der letzten Messung.`,
        );
        expect(sentence(en, "en", found)).toBe(
          `k: rank 4 → ${to} since the last measurement.`,
        );
      });

      it("names the measured depth for a keyword missing from a complete list", () => {
        const found = rule(
          evaluateRules(facts(depth, [state({ checkedDepth: depth })])),
        )!;
        expect(found.params.to).toBe(`${depth}+`);
        expect(sentence(de, "de", found)).toBe(
          `k: Rang 4 → ${depth}+ seit der letzten Messung.`,
        );
        expect(sentence(en, "en", found)).toBe(
          `k: rank 4 → ${depth}+ since the last measurement.`,
        );
        if (depth < 100) {
          expect(sentence(de, "de", found)).not.toContain("100");
          expect(sentence(en, "en", found)).not.toContain("100");
        }
      });

      it("leaves out a keyword whose list ended early (unknown, RANKH-115)", () => {
        const found = rule(
          evaluateRules(
            facts(depth, [state({ rankKnown: false, checkedDepth: 8 })]),
          ),
        );
        expect(found).toBeNull();
      });
    });
  }

  it("takes the keyword's own checked depth before the account's", () => {
    /* A list asked for 20 while the account now measures at 30. */
    const found = rule(
      evaluateRules(facts(30, [state({ checkedDepth: 20 })])),
    )!;
    expect(found.params.to).toBe("20+");
  });

  it("falls back to the account's depth when the day recorded none", () => {
    for (const checkedDepth of [null, undefined]) {
      const found = rule(evaluateRules(facts(30, [state({ checkedDepth })])))!;
      expect(found.params.to).toBe("30+");
    }
  });

  it("sorts a missing keyword one place past its list's end", () => {
    /* 4 → 30+ falls 27 places, 2 → 25 falls 23: the first is the example. */
    const found = rule(
      evaluateRules(
        facts(30, [
          state({ keyword: "found", rank: 25, previousRank: 2 }),
          state({ keyword: "missing", checkedDepth: 30 }),
        ]),
      ),
    )!;
    expect(found.params).toMatchObject({ keyword: "missing", to: "30+" });
    /* 9 → 30+ falls 22 places, 2 → 25 falls 23. */
    const other = rule(
      evaluateRules(
        facts(30, [
          state({ keyword: "found", rank: 25, previousRank: 2 }),
          state({ keyword: "missing", previousRank: 9, checkedDepth: 30 }),
        ]),
      ),
    )!;
    expect(other.params).toMatchObject({ keyword: "found", to: 25 });
  });
});
