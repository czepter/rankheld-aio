import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import { projectDomain } from "./constants";
import { toItems } from "./ranking-shapes";

/**
 * Relocated from server/utils/tracked-competitors.ts (Task 6 of the
 * sub-project 4 plan), database calls routed through repositories. Logic is
 * unchanged, including the dead 409-on-duplicate catch that lives in the
 * `competitors/index.post.ts` adapter (a `DrizzleQueryError` whose own
 * `.code` is undefined, so the handler never fires) — frozen by the
 * characterization tests from Tasks 1-2, not fixed here.
 */

export type CompetitorKeywordRank = {
  trackedKeywordCuid: string;
  keyword: string;
  rank: number | null;
};

export function normalizeDomain(input: string): string {
  return projectDomain(input).replace(/^www\./, "");
}

type SerpItem = { rank: number; url: string; domain: string; title: string };

export async function latestSerpItemsByKeyword(
  projectId: number,
): Promise<Map<string, { keyword: string; cuid: string; items: SerpItem[] }>> {
  const tracked = await trackedKeywordRepo.listByProject(projectId);

  const activeTracked = tracked.filter((t) => t.active);
  if (activeTracked.length === 0) return new Map();

  const serpKeywordIds = [...new Set(activeTracked.map((t) => t.serpKeywordId))];
  const rankingRows = await serpRankingRepo.listBySerpKeywordIds(
    serpKeywordIds,
    serpRankingRepo.recentRankingsLowerBound(),
  );

  const latestBySerpKeywordId = new Map<number, SerpItem[]>();
  for (const row of rankingRows) {
    if (latestBySerpKeywordId.has(row.serpKeywordId)) continue;
    latestBySerpKeywordId.set(row.serpKeywordId, toItems(row.items) as SerpItem[]);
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

export function resolveCompetitorRanking(
  byKeyword: ReadonlyMap<string, { keyword: string; cuid: string; items: SerpItem[] }>,
  normalizedDomain: string,
): CompetitorKeywordRank[] {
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

/** A project's tracked competitors, joined with their live SERP-derived summary. */
export async function listCompetitorsWithSummary(projectId: number): Promise<
  { id: string; domain: string; label: string | null; avgPosition: number | null; visibilityPct: number; overlapCount: number }[]
> {
  const rows = await trackedCompetitorRepo.listByProject(projectId);
  const byKeyword = await latestSerpItemsByKeyword(projectId);

  return rows.map((row) => {
    const rankings = resolveCompetitorRanking(byKeyword, row.domain);
    const summary = summarizeCompetitor(rankings);
    return { id: row.cuid, domain: row.domain, label: row.label, ...summary };
  });
}

/** Inserts one tracked competitor. Throws on a duplicate `(projectId, domain)` — see module docstring. */
export async function addCompetitor(
  projectId: number,
  domain: string,
  label: string | null,
): Promise<{ id: string; domain: string; label: string | null }> {
  const normalized = normalizeDomain(domain);
  const row = await trackedCompetitorRepo.insert({
    projectId,
    domain: normalized,
    label,
  });
  return { id: row.cuid, domain: row.domain, label: row.label };
}

export type RemoveCompetitorResult = { ok: true } | { ok: false; reason: "not_found" };

export async function removeCompetitor(
  projectId: number,
  cuid: string,
): Promise<RemoveCompetitorResult> {
  const row = await trackedCompetitorRepo.findByProjectAndCuid(projectId, cuid);
  if (!row) return { ok: false, reason: "not_found" };

  await trackedCompetitorRepo.deleteById(row.id);
  return { ok: true };
}

export async function suggestCompetitorDomains(
  projectId: number,
  rootUrl: string,
): Promise<{ domain: string; occurrenceCount: number }[]> {
  const ownDomain = rootUrl ? normalizeDomain(rootUrl) : "";

  const [existing, declined] = await Promise.all([
    trackedCompetitorRepo.listDomainsByProject(projectId),
    trackedCompetitorRepo.listDeclinedDomainsByProject(projectId),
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

export async function declineCompetitorDomain(projectId: number, domain: string): Promise<void> {
  await trackedCompetitorRepo.insertDeclineIgnoringDuplicate(projectId, domain);
}
