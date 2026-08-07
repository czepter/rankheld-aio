/**
 * Pure keyword-group suggestion engine.
 *
 * Mines frequent terms (unigrams + bigrams) from a project's queries, weights
 * them by clicks/impressions, and drops terms already covered by an existing
 * group. Each suggestion seeds a one-click `contains` group.
 *
 * Exclusion reuses the SAME matcher as membership (queryMatchesRule), so a term
 * is hidden exactly when a query containing it would already land in a group.
 */
import { queryMatchesRule, type KeywordGroupRule } from "./keyword-group-match";

export type SuggestionInputQuery = {
  normalizedQuery: string;
  clicks: number;
  impressions: number;
};

export type KeywordGroupSuggestion = {
  term: string;
  matchedQueryCount: number;
  clicks: number;
  impressions: number;
};

// Small German + generic stop-word set; single characters are dropped via
// minTermLength so they are not listed here.
export const DEFAULT_KEYWORD_GROUP_STOPWORDS: ReadonlySet<string> = new Set([
  "der",
  "die",
  "das",
  "den",
  "dem",
  "des",
  "ein",
  "eine",
  "einen",
  "einem",
  "einer",
  "und",
  "oder",
  "aber",
  "für",
  "mit",
  "von",
  "vom",
  "zum",
  "zur",
  "im",
  "in",
  "an",
  "am",
  "auf",
  "aus",
  "bei",
  "ist",
  "sind",
  "wie",
  "was",
  "wo",
  "wer",
  "the",
  "and",
  "or",
  "for",
  "with",
  "of",
  "to",
  "in",
  "on",
  "a",
  "an",
]);

type Accumulator = {
  term: string;
  matchedQueryCount: number;
  clicks: number;
  impressions: number;
};

function extractCandidateTerms(
  normalizedQuery: string,
  minTermLength: number,
  stopwords: ReadonlySet<string>,
): Set<string> {
  const tokens = normalizedQuery
    .split(/\s+/)
    .filter((token) => token.length > 0);
  const terms = new Set<string>();

  for (let index = 0; index < tokens.length; index++) {
    const unigram = tokens[index]!;
    if (unigram.length >= minTermLength && !stopwords.has(unigram)) {
      terms.add(unigram);
    }

    const next = tokens[index + 1];
    if (next) {
      // Keep a bigram even if one half is a stop word ("günstiger fotograf").
      terms.add(`${unigram} ${next}`);
    }
  }

  return terms;
}

export function buildKeywordGroupSuggestions(args: {
  queries: readonly SuggestionInputQuery[];
  existingRules?: readonly KeywordGroupRule[];
  limit?: number;
  minQueryCount?: number;
  minTermLength?: number;
  stopwords?: ReadonlySet<string>;
}): KeywordGroupSuggestion[] {
  const {
    queries,
    existingRules = [],
    limit = 10,
    minQueryCount = 2,
    minTermLength = 2,
    stopwords = DEFAULT_KEYWORD_GROUP_STOPWORDS,
  } = args;

  const accumulators = new Map<string, Accumulator>();

  for (const query of queries) {
    const terms = extractCandidateTerms(
      query.normalizedQuery,
      minTermLength,
      stopwords,
    );
    for (const term of terms) {
      const existing = accumulators.get(term);
      if (existing) {
        existing.matchedQueryCount += 1;
        existing.clicks += query.clicks;
        existing.impressions += query.impressions;
      } else {
        accumulators.set(term, {
          term,
          matchedQueryCount: 1,
          clicks: query.clicks,
          impressions: query.impressions,
        });
      }
    }
  }

  const isCovered = (term: string) =>
    existingRules.some((rule) => queryMatchesRule(term, rule));

  return Array.from(accumulators.values())
    .filter(
      (candidate) =>
        candidate.matchedQueryCount >= minQueryCount &&
        !isCovered(candidate.term),
    )
    .sort(
      (a, b) =>
        b.clicks - a.clicks ||
        b.matchedQueryCount - a.matchedQueryCount ||
        b.impressions - a.impressions ||
        a.term.localeCompare(b.term),
    )
    .slice(0, limit)
    .map((candidate) => ({
      term: candidate.term,
      matchedQueryCount: candidate.matchedQueryCount,
      clicks: candidate.clicks,
      impressions: candidate.impressions,
    }));
}
