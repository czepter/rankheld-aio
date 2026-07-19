import { desc, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  projects,
  serpRankings,
  trackedCompetitorDeclines,
  trackedCompetitors,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import { projectDomain } from "./serp-keywords";

export type CompetitorKeywordRank = {
  trackedKeywordCuid: string;
  keyword: string;
  rank: number | null;
};

export function normalizeDomain(input: string): string {
  return projectDomain(input).replace(/^www\./, "");
}

type SerpItem = { rank: number; url: string; domain: string; title: string };

// Matches the established cast pattern for the `serp_rankings.items` jsonb
// column (see `toItems` in server/utils/serp-keywords.ts): the column has no
// static Drizzle type, so validate its shape at runtime rather than trusting
// an `as` cast.
function toItems(value: unknown): SerpItem[] {
  return Array.isArray(value) ? (value as SerpItem[]) : [];
}

async function latestSerpItemsByKeyword(
  projectId: number,
): Promise<Map<string, { keyword: string; cuid: string; items: SerpItem[] }>> {
  const tracked = await db
    .select({
      cuid: trackedKeywords.cuid,
      keyword: trackedKeywords.keyword,
      serpKeywordId: trackedKeywords.serpKeywordId,
      active: trackedKeywords.active,
    })
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, projectId));

  const activeTracked = tracked.filter((t) => t.active);
  if (activeTracked.length === 0) return new Map();

  const serpKeywordIds = [...new Set(activeTracked.map((t) => t.serpKeywordId))];
  const rankingRows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      items: serpRankings.items,
      date: serpRankings.date,
    })
    .from(serpRankings)
    .where(inArray(serpRankings.serpKeywordId, serpKeywordIds))
    .orderBy(desc(serpRankings.date));

  const latestBySerpKeywordId = new Map<number, SerpItem[]>();
  for (const row of rankingRows) {
    if (latestBySerpKeywordId.has(row.serpKeywordId)) continue;
    latestBySerpKeywordId.set(row.serpKeywordId, toItems(row.items));
  }

  const result = new Map<string, { keyword: string; cuid: string; items: SerpItem[] }>();
  for (const t of activeTracked) {
    result.set(t.cuid, {
      keyword: t.keyword,
      cuid: t.cuid,
      items: latestBySerpKeywordId.get(t.serpKeywordId) ?? [],
    });
  }
  return result;
}

export async function resolveCompetitorRanking(
  projectId: number,
  normalizedDomain: string,
): Promise<CompetitorKeywordRank[]> {
  const byKeyword = await latestSerpItemsByKeyword(projectId);
  const results: CompetitorKeywordRank[] = [];
  for (const { keyword, cuid, items } of byKeyword.values()) {
    const match = items.find((item) => normalizeDomain(item.domain) === normalizedDomain);
    results.push({ trackedKeywordCuid: cuid, keyword, rank: match?.rank ?? null });
  }
  return results;
}

export function summarizeCompetitor(rankings: readonly CompetitorKeywordRank[]): {
  avgPosition: number | null;
  visibilityPct: number;
  overlapCount: number;
} {
  if (rankings.length === 0) return { avgPosition: null, visibilityPct: 0, overlapCount: 0 };

  const ranked = rankings.filter((r) => typeof r.rank === "number");
  const avgPosition =
    ranked.length > 0
      ? Math.round((ranked.reduce((sum, r) => sum + (r.rank as number), 0) / ranked.length) * 10) / 10
      : null;
  const visibilityPct = Math.round((ranked.length / rankings.length) * 1000) / 10;

  return { avgPosition, visibilityPct, overlapCount: ranked.length };
}

export async function suggestCompetitorDomains(
  projectId: number,
): Promise<{ domain: string; occurrenceCount: number }[]> {
  const [project] = await db
    .select({ rootUrl: projects.rootUrl })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const ownDomain = project ? normalizeDomain(project.rootUrl) : "";

  const [existing, declined] = await Promise.all([
    db
      .select({ domain: trackedCompetitors.domain })
      .from(trackedCompetitors)
      .where(eq(trackedCompetitors.projectId, projectId)),
    db
      .select({ domain: trackedCompetitorDeclines.domain })
      .from(trackedCompetitorDeclines)
      .where(eq(trackedCompetitorDeclines.projectId, projectId)),
  ]);
  const excluded = new Set<string>([
    ownDomain,
    ...existing.map((e) => normalizeDomain(e.domain)),
    ...declined.map((d) => normalizeDomain(d.domain)),
    ...AGGREGATOR_DOMAIN_BLOCKLIST,
  ]);

  const byKeyword = await latestSerpItemsByKeyword(projectId);
  const occurrenceByDomain = new Map<string, number>();
  for (const { items } of byKeyword.values()) {
    const domainsSeenThisKeyword = new Set(items.map((item) => normalizeDomain(item.domain)));
    for (const domain of domainsSeenThisKeyword) {
      if (excluded.has(domain)) continue;
      occurrenceByDomain.set(domain, (occurrenceByDomain.get(domain) ?? 0) + 1);
    }
  }

  return [...occurrenceByDomain.entries()]
    .filter(([, count]) => count >= 3)
    .map(([domain, occurrenceCount]) => ({ domain, occurrenceCount }))
    .sort((a, b) => b.occurrenceCount - a.occurrenceCount);
}
