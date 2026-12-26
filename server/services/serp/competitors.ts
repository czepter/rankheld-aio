import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import { avgPosition } from "~~/shared/utils/serp-position";
import { ServiceError } from "#server/services/errors";
import { getCompetitorLimit } from "#server/services/research/project-context";
import { projectDomain } from "./constants";
import { loadCoverage } from "./coverage";
import { toItems, visibilityScore } from "./ranking-shapes";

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
  volume: number | null;
  /** The list ended early without the domain: the position is unknown. */
  unknown?: boolean;
};

export function normalizeDomain(input: string): string {
  return projectDomain(input).replace(/^www\./, "");
}

type SerpItem = { rank: number; url: string; domain: string; title: string };
type KeywordEntry = {
  keyword: string;
  cuid: string;
  items: SerpItem[];
  /** The list counts as measured (listCoverage); taken as true when not said. */
  complete?: boolean;
  volume: number | null;
};

export async function latestSerpItemsByKeyword(
  projectId: number,
): Promise<Map<string, KeywordEntry>> {
  const tracked = await trackedKeywordRepo.listByProject(projectId);

  const activeTracked = tracked.filter((t) => t.active);
  if (activeTracked.length === 0) return new Map();

  const serpKeywordIds = [
    ...new Set(activeTracked.map((t) => t.serpKeywordId)),
  ];
  const [rankingRows, keywordRows] = await Promise.all([
    serpRankingRepo.listBySerpKeywordIds(
      serpKeywordIds,
      serpRankingRepo.recentRankingsLowerBound(),
      projectId,
    ),
    serpKeywordRepo.findByIds(serpKeywordIds),
  ]);

  // Newest first, so the first row of each keyword is its latest.
  const latestRows = new Map<number, (typeof rankingRows)[number]>();
  for (const row of rankingRows) {
    if (latestRows.has(row.serpKeywordId)) continue;
    latestRows.set(row.serpKeywordId, row);
  }
  const dates = [...latestRows.values()].map((row) => row.date).sort();
  const loaded =
    dates.length > 0
      ? await loadCoverage(projectId, serpKeywordIds, dates[0]!, dates.at(-1)!)
      : null;

  const keywordById = new Map(keywordRows.map((k) => [k.id, k]));
  const normalizedKeywords = [
    ...new Set(keywordRows.map((k) => k.normalizedKeyword)),
  ];
  const volumeRows =
    await serpKeywordRepo.findVolumesByNormalizedKeywords(normalizedKeywords);
  const volumeByKey = new Map(
    volumeRows.map((v) => [
      `${v.normalizedKeyword}:${v.locationCode}:${v.languageCode}`,
      v,
    ]),
  );

  const result = new Map<string, KeywordEntry>();
  for (const t of activeTracked) {
    const unit = keywordById.get(t.serpKeywordId);
    const volume = unit
      ? (volumeByKey.get(
          `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
        )?.searchVolume ?? null)
      : null;
    const row = latestRows.get(t.serpKeywordId);
    const items = (row ? toItems(row.items) : []) as SerpItem[];
    result.set(t.cuid, {
      keyword: t.keyword,
      cuid: t.cuid,
      items,
      complete:
        !row ||
        loaded!.coverage({ ...row, resultCount: items.length }).complete,
      volume,
    });
  }
  return result;
}

export type CompetitorKeywordItem = {
  trackedKeywordCuid: string;
  keyword: string;
  rank: number | null;
  url: string | null;
  title: string | null;
  volume: number | null;
  /** The list ended early without the domain: the position is unknown. */
  unknown?: boolean;
};

/**
 * Keeps url and title alongside the rank — resolveCompetitorRanking below
 * throws both away, which is fine for the board's summary numbers but not
 * for the detail page, where "which page" is the point. A sister function
 * rather than widening resolveCompetitorRanking's return type, because that
 * type has 2 in-repo callers (listCompetitorsWithSummary,
 * suggestCompetitorDomains) and neither needs the extra fields. This
 * function itself is currently unused outside its own test and the
 * resolveCompetitorRanking wrapper below — the detail service
 * (competitor-detail.ts) ended up reimplementing domain-matching itself via
 * its own rankFor rather than calling this.
 */
export function resolveCompetitorItems(
  byKeyword: ReadonlyMap<string, KeywordEntry>,
  normalizedDomain: string,
): CompetitorKeywordItem[] {
  const results: CompetitorKeywordItem[] = [];
  for (const {
    keyword,
    cuid,
    items,
    complete = true,
    volume,
  } of byKeyword.values()) {
    const match = items.find(
      (item) => normalizeDomain(item.domain) === normalizedDomain,
    );
    results.push({
      trackedKeywordCuid: cuid,
      keyword,
      rank: match?.rank ?? null,
      url: match?.url ?? null,
      title: match?.title ?? null,
      volume,
      ...(!match && !complete ? { unknown: true } : {}),
    });
  }
  return results;
}

export function resolveCompetitorRanking(
  byKeyword: ReadonlyMap<string, KeywordEntry>,
  normalizedDomain: string,
): CompetitorKeywordRank[] {
  return resolveCompetitorItems(byKeyword, normalizedDomain).map(
    ({ trackedKeywordCuid, keyword, rank, volume, unknown }) => ({
      trackedKeywordCuid,
      keyword,
      rank,
      volume,
      ...(unknown ? { unknown } : {}),
    }),
  );
}

export type CompetitorSummary = {
  avgPosition: number | null;
  /** % of tracked keywords this competitor appears in the SERP for at all (renamed from visibilityPct — a bare appearance count, not weighted). Null while one keyword's position is unknown. */
  coveragePct: number | null;
  /** Same volume-weighted CTR-curve score as the project's own visibility KPI — directly comparable. Null while one keyword's position is unknown. */
  visibilityScore: number | null;
  visibilityWeighted: boolean;
  overlapCount: number;
};

export function summarizeCompetitor(
  rankings: readonly CompetitorKeywordRank[],
): CompetitorSummary {
  if (rankings.length === 0) {
    return {
      avgPosition: null,
      coveragePct: 0,
      visibilityScore: 0,
      visibilityWeighted: false,
      overlapCount: 0,
    };
  }

  const ranked = rankings.filter((r) => typeof r.rank === "number");
  const position = avgPosition(ranked.map((r) => r.rank));
  const coveragePct = Math.round((ranked.length / rankings.length) * 1000) / 10;
  const visibility = visibilityScore(
    rankings.map((r) => ({ rank: r.rank, volume: r.volume })),
  );

  // Over the other keywords alone both would move although nothing moved.
  const unknown = rankings.some((r) => r.unknown);

  return {
    avgPosition: position.value,
    coveragePct: unknown ? null : coveragePct,
    visibilityScore: unknown ? null : visibility.score,
    visibilityWeighted: visibility.weighted,
    overlapCount: ranked.length,
  };
}

/** A project's tracked competitors, joined with their live SERP-derived summary. */
export async function listCompetitorsWithSummary(
  projectId: number,
): Promise<
  ({ id: string; domain: string; label: string | null } & CompetitorSummary)[]
> {
  const rows = await trackedCompetitorRepo.listByProject(projectId);
  // Skip the 90-day fan-out (latestSerpItemsByKeyword selects every active
  // tracked keyword's full items JSON) when there's nothing to summarize —
  // this now runs on every keyword-detail page load via snapshot.ts, not
  // just the dedicated competitors page.
  if (rows.length === 0) return [];

  const byKeyword = await latestSerpItemsByKeyword(projectId);

  return rows.map((row) => {
    const rankings = resolveCompetitorRanking(byKeyword, row.domain);
    const summary = summarizeCompetitor(rankings);
    return { id: row.cuid, domain: row.domain, label: row.label, ...summary };
  });
}

/**
 * Inserts one tracked competitor. Throws on a duplicate `(projectId, domain)`
 * (see module docstring) and refuses a new one above the project's limit, as
 * the bulk add does: the count and the insert share the competitor lock. A
 * board that is already above the limit keeps what it has.
 */
export async function addCompetitor(
  projectId: number,
  domain: string,
  label: string | null,
): Promise<{ id: string; domain: string; label: string | null }> {
  const normalized = normalizeDomain(domain);
  const limit = await getCompetitorLimit(projectId);
  return trackedCompetitorRepo.withCompetitorLock(projectId, async () => {
    const board = await trackedCompetitorRepo.listByProject(projectId);
    // A domain that is on the board already is the duplicate the insert reports.
    if (
      board.length >= limit &&
      !board.some((row) => row.domain === normalized)
    ) {
      throw new ServiceError(409, `A project may track ${limit} competitors`, {
        code: "limit_reached",
        limit,
      });
    }
    const row = await trackedCompetitorRepo.insert({
      projectId,
      domain: normalized,
      label,
    });
    return { id: row.cuid, domain: row.domain, label: row.label };
  });
}

export type RemoveCompetitorResult =
  { ok: true } | { ok: false; reason: "not_found" };

export async function removeCompetitor(
  projectId: number,
  cuid: string,
): Promise<RemoveCompetitorResult> {
  const row = await trackedCompetitorRepo.findByProjectAndCuid(projectId, cuid);
  if (!row) return { ok: false, reason: "not_found" };

  await trackedCompetitorRepo.deleteById(row.id);
  return { ok: true };
}

type DomainClassification = {
  domain: string;
  occurrenceCount: number;
  totalKeywordCount: number;
  avgPosition: number | null;
  kind: "site" | "directory";
};

/**
 * Directories rank broadly but shallowly: present for most of a project's
 * keywords, rarely inside the top ten. That pattern is the only signal
 * available without a curated list, so it is what the label is based on.
 * Only domains seen for at least three keywords are classified.
 */
const DIRECTORY_COVERAGE = 0.6;
const DIRECTORY_MIN_AVG_POSITION = 10;

function classifyDomains(
  byKeyword: ReadonlyMap<string, KeywordEntry>,
  excluded: ReadonlySet<string>,
): DomainClassification[] {
  const occurrenceByDomain = new Map<string, number>();
  for (const { items } of byKeyword.values()) {
    const domainsSeenThisKeyword = new Set(
      items.map((item) => normalizeDomain(item.domain)),
    );
    for (const domain of domainsSeenThisKeyword) {
      if (excluded.has(domain)) continue;
      occurrenceByDomain.set(domain, (occurrenceByDomain.get(domain) ?? 0) + 1);
    }
  }

  const totalKeywordCount = byKeyword.size;

  return [...occurrenceByDomain.entries()]
    .filter(([, count]) => count >= 3)
    .map(([domain, occurrenceCount]) => {
      const rankings = resolveCompetitorRanking(byKeyword, domain);
      const ranked = rankings
        .filter((r) => typeof r.rank === "number")
        .map((r) => r.rank);
      const average = avgPosition(ranked).value;
      const broad =
        totalKeywordCount > 0 &&
        occurrenceCount / totalKeywordCount >= DIRECTORY_COVERAGE;
      const shallow = average !== null && average > DIRECTORY_MIN_AVG_POSITION;

      return {
        domain,
        occurrenceCount,
        totalKeywordCount,
        avgPosition: average,
        kind: broad && shallow ? ("directory" as const) : ("site" as const),
      };
    })
    .sort((a, b) => b.occurrenceCount - a.occurrenceCount);
}

export async function suggestCompetitorDomains(
  projectId: number,
  rootUrl: string,
): Promise<DomainClassification[]> {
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

  return classifyDomains(await latestSerpItemsByKeyword(projectId), excluded);
}

/**
 * The domains the suggestion logic would label a directory, whether or not
 * they are tracked or declined already.
 */
export async function listDirectoryDomains(
  projectId: number,
  rootUrl: string,
): Promise<Set<string>> {
  const excluded = new Set<string>([
    rootUrl ? normalizeDomain(rootUrl) : "",
    ...AGGREGATOR_DOMAIN_BLOCKLIST,
  ]);
  const classified = classifyDomains(
    await latestSerpItemsByKeyword(projectId),
    excluded,
  );
  return new Set(
    classified.filter((c) => c.kind === "directory").map((c) => c.domain),
  );
}

export async function declineCompetitorDomain(
  projectId: number,
  domain: string,
): Promise<void> {
  await trackedCompetitorRepo.insertDeclineIgnoringDuplicate(projectId, domain);
}
