import type { PaaLookupQuestion } from "~~/shared/types/paa-lookup";
import type { SerpFeatureItem } from "~~/shared/types/serp-rankings";
import { isOwnSerpSource } from "~~/shared/utils/own-profiles";

export type { PaaLookupQuestion };

/** The questions of one parsed result page, in the order Google showed them. */
export function paaQuestionsOf(
  featureItems: readonly SerpFeatureItem[],
  domain: string,
  ownProfiles: readonly string[],
): PaaLookupQuestion[] {
  return featureItems.flatMap((item) => {
    if (item.type !== "people_also_ask" || !item.question) return [];
    const source =
      item.domain || item.url
        ? { domain: item.domain, url: item.url, title: item.title }
        : null;
    return [
      {
        question: item.question,
        source,
        ownSource: source ? isOwnSerpSource(source, domain, ownProfiles) : null,
        answer: item.description ?? null,
        otherSources: item.otherSources ?? [],
      },
    ];
  });
}
