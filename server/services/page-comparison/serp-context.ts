import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import {
  toFeatureItems,
  toFeatures,
  toItems,
} from "#server/services/serp/ranking-shapes";
import type {
  ComparisonSerpContext,
  ComparisonSerpPage,
} from "~~/shared/types/page-comparison";
import type {
  SerpAiOverviewSection,
  SerpFeatureItem,
  SerpResultItem,
} from "~~/shared/types/serp-rankings";
import { sameUrl } from "~~/shared/utils/page-comparison-url";

import { PREVIEW_SERP_LIMIT } from "./limits";

export type LatestSerp = {
  date: string;
  items: SerpResultItem[];
  features: string[];
  featureItems: SerpFeatureItem[];
  aiOverviewSections: SerpAiOverviewSection[] | null;
};

/** The newest SERP day the project may see, cut to the top of the list. */
export async function loadLatestSerp(
  projectId: number,
  serpKeywordId: number,
): Promise<LatestSerp | null> {
  const row = await serpRankingRepo.findLatestBySerpKeywordId(
    serpKeywordId,
    projectId,
  );
  if (!row) return null;
  return {
    date: row.date,
    items: toItems(row.items)
      .filter((item) => item.rank <= PREVIEW_SERP_LIMIT)
      .sort((a, b) => a.rank - b.rank),
    features: toFeatures(row.features),
    featureItems: toFeatureItems(row.featureItems),
    aiOverviewSections: Array.isArray(row.aiOverviewSections)
      ? (row.aiOverviewSections as SerpAiOverviewSection[])
      : null,
  };
}

function questionsOf(featureItems: readonly SerpFeatureItem[]): string[] {
  const seen = new Set<string>();
  const questions: string[] = [];
  for (const item of featureItems) {
    if (item.type !== "people_also_ask") continue;
    const question = item.question?.trim();
    if (!question) continue;
    const key = question.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    questions.push(question);
  }
  return questions;
}

function aiOverviewUrlsOf(serp: LatestSerp): string[] {
  const urls = new Set<string>();
  for (const section of serp.aiOverviewSections ?? []) {
    for (const url of section.sourceUrls ?? []) if (url) urls.add(url);
  }
  for (const item of serp.featureItems) {
    if (item.type === "ai_overview" && item.url) urls.add(item.url);
  }
  return [...urls];
}

function featuredSnippetUrlOf(serp: LatestSerp): string | null {
  const item = serp.items.find((candidate) => candidate.isFeaturedSnippet);
  if (item) return item.url;
  return (
    serp.featureItems.find(
      (candidate) => candidate.type === "featured_snippet" && candidate.url,
    )?.url ?? null
  );
}

export function buildSerpContext(serp: LatestSerp): ComparisonSerpContext {
  return {
    date: serp.date,
    depth: serp.items.length,
    paaQuestions: questionsOf(serp.featureItems),
    features: serp.features,
    aiOverviewUrls: aiOverviewUrlsOf(serp),
    featuredSnippetUrl: featuredSnippetUrlOf(serp),
  };
}

/** What the pinned SERP day says about one URL; null without a SERP day. */
export function serpPageFor(
  url: string,
  serp: LatestSerp | null,
  ctx: ComparisonSerpContext | null,
): ComparisonSerpPage | null {
  if (!serp || !ctx) return null;
  const item = serp.items.find((candidate) => sameUrl(candidate.url, url));
  return {
    rank: item?.rank ?? null,
    title: item?.title ?? null,
    description: item?.description ?? null,
    citedInAiOverview: ctx.aiOverviewUrls.some((cited) => sameUrl(cited, url)),
    isFeaturedSnippet:
      item?.isFeaturedSnippet === true ||
      (ctx.featuredSnippetUrl !== null && sameUrl(ctx.featuredSnippetUrl, url)),
  };
}
