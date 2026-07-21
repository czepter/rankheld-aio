import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyQuery,
  keywordQueries,
  keywordSearchVolume,
  pages,
  projectGscProperties,
  serpKeywords,
  serpRankings,
  trackedKeywordGroups,
  trackedKeywords,
} from "#server/db/schema.postgres";
import {
  ownItemForDomain,
  ownRankForDomain,
} from "#server/workers/lib/serp/dataforseo";
import {
  isSerpKeywordDevice,
  normalizeSerpKeyword,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";
import {
  isSerpFetchFrequency,
  maxSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import type {
  KeywordRankingDetail,
  RankHistoryPoint,
  RankingsSummary,
  SerpFeatureFlag,
  SerpResultItem,
  SerpSnapshot,
  SerpTrendPoint,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import {
  loadTrackedKeywordGroupsWithRules,
  resolveTrackedKeywordGroup,
} from "./tracked-keyword-group-resolve";

// German-first defaults (product default locale). location_code 2276 = Germany.
export const DEFAULT_SERP_LOCATION_CODE = 2276;
export const DEFAULT_SERP_LANGUAGE = "de";
export const DEFAULT_SERP_DEVICE: SerpKeywordDevice = "desktop";

export function projectDomain(rootUrl: string): string {
  try {
    return new URL(rootUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return rootUrl
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]!
      .toLowerCase();
  }
}

type SerpKeywordUnitInput = {
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
};

export function resolveUnitInput(opts?: {
  locationCode?: number;
  languageCode?: string;
  device?: string;
}): SerpKeywordUnitInput {
  return {
    locationCode:
      typeof opts?.locationCode === "number"
        ? opts.locationCode
        : DEFAULT_SERP_LOCATION_CODE,
    languageCode: opts?.languageCode || DEFAULT_SERP_LANGUAGE,
    device: isSerpKeywordDevice(opts?.device)
      ? opts.device
      : DEFAULT_SERP_DEVICE,
  };
}

/** Find-or-create the technical unit for one keyword (deduplicated globally). */
async function findOrCreateSerpKeyword(
  keyword: string,
  unit: SerpKeywordUnitInput,
): Promise<{ id: number; normalizedKeyword: string } | null> {
  const normalizedKeyword = normalizeSerpKeyword(keyword);
  if (!normalizedKeyword) return null;

  const [inserted] = await db
    .insert(serpKeywords)
    .values({
      keyword: keyword.trim(),
      normalizedKeyword,
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
      device: unit.device,
    })
    .onConflictDoNothing({
      target: [
        serpKeywords.normalizedKeyword,
        serpKeywords.locationCode,
        serpKeywords.languageCode,
        serpKeywords.device,
      ],
    })
    .returning({ id: serpKeywords.id });

  if (inserted) return { id: inserted.id, normalizedKeyword };

  const [existing] = await db
    .select({ id: serpKeywords.id })
    .from(serpKeywords)
    .where(
      and(
        eq(serpKeywords.normalizedKeyword, normalizedKeyword),
        eq(serpKeywords.locationCode, unit.locationCode),
        eq(serpKeywords.languageCode, unit.languageCode),
        eq(serpKeywords.device, unit.device),
      ),
    )
    .limit(1);

  return existing ? { id: existing.id, normalizedKeyword } : null;
}

export type CreateTrackedKeywordsResult = {
  created: number;
  skipped: number;
  serpKeywordIds: number[];
};

/**
 * Re-derive a technical unit's resolved cadence: MAX(fetch_frequency) across
 * every active tracked_keywords row referencing it. Call after any write that
 * can change the max — a tracked_keywords insert, its fetchFrequency changing,
 * or it being (de)activated.
 */
export async function recomputeSerpKeywordFrequency(
  serpKeywordId: number,
): Promise<void> {
  const rows = await db
    .select({ fetchFrequency: trackedKeywords.fetchFrequency })
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.serpKeywordId, serpKeywordId),
        eq(trackedKeywords.active, true),
      ),
    );

  const frequencies = rows
    .map((r) => r.fetchFrequency)
    .filter(isSerpFetchFrequency);
  const resolved = maxSerpFetchFrequency(frequencies);

  await db
    .update(serpKeywords)
    .set({ fetchFrequency: resolved })
    .where(eq(serpKeywords.id, serpKeywordId));
}

/**
 * Create project-scoped tracked keywords, deduplicating onto shared technical
 * units. Returns the affected serp_keyword ids so the caller can enqueue a first
 * measurement.
 */
export async function createTrackedKeywords(
  projectId: number,
  keywords: readonly string[],
  opts?: {
    locationCode?: number;
    languageCode?: string;
    device?: string;
    fetchFrequency?: string;
  },
): Promise<CreateTrackedKeywordsResult> {
  const unit = resolveUnitInput(opts);
  const fetchFrequency: SerpFetchFrequency = isSerpFetchFrequency(
    opts?.fetchFrequency,
  )
    ? opts.fetchFrequency
    : "medium";
  let created = 0;
  let skipped = 0;
  const serpKeywordIds: number[] = [];
  const seen = new Set<string>();

  for (const raw of keywords) {
    const normalizedKeyword = normalizeSerpKeyword(raw);
    if (!normalizedKeyword || seen.has(normalizedKeyword)) {
      skipped++;
      continue;
    }
    seen.add(normalizedKeyword);

    const serpKeyword = await findOrCreateSerpKeyword(raw, unit);
    if (!serpKeyword) {
      skipped++;
      continue;
    }

    const [insertedTracked] = await db
      .insert(trackedKeywords)
      .values({
        projectId,
        serpKeywordId: serpKeyword.id,
        keyword: raw.trim(),
        normalizedKeyword,
        source: "manual",
        fetchFrequency,
      })
      .onConflictDoNothing({
        target: [trackedKeywords.projectId, trackedKeywords.serpKeywordId],
      })
      .returning({ id: trackedKeywords.id });

    if (insertedTracked) {
      created++;
      serpKeywordIds.push(serpKeyword.id);
      await recomputeSerpKeywordFrequency(serpKeyword.id);
    } else {
      skipped++;
    }
  }

  return { created, skipped, serpKeywordIds };
}

type TrackedRow = typeof trackedKeywords.$inferSelect;
type SerpKeywordRow = typeof serpKeywords.$inferSelect;

function toItems(value: unknown): SerpResultItem[] {
  return Array.isArray(value) ? (value as SerpResultItem[]) : [];
}

function toFeatures(value: unknown): SerpFeatureFlag[] {
  return Array.isArray(value) ? (value as SerpFeatureFlag[]) : [];
}

/**
 * Organic CTR-curve weights (rank 1-10) used for the visibility score, based
 * on published aggregate CTR studies (Advanced Web Ranking) — a page ranking
 * #1 captures the full 100% weight, #11+ captures 0.
 */
const VISIBILITY_WEIGHTS: Record<number, number> = {
  1: 100,
  2: 60,
  3: 40,
  4: 30,
  5: 22,
  6: 16,
  7: 12,
  8: 9,
  9: 7,
  10: 5,
};

function visibilityWeight(rank: number | null): number {
  if (rank === null) return 0;
  return VISIBILITY_WEIGHTS[rank] ?? 0;
}

/** 0-100 CTR-weighted share of ranking potential captured across all tracked keywords. */
function visibilityScore(ranks: readonly (number | null)[]): number {
  if (ranks.length === 0) return 0;
  const total = ranks.reduce<number>(
    (sum, rank) => sum + visibilityWeight(rank),
    0,
  );
  return Math.round((total / ranks.length) * 10) / 10;
}

export function buildSnapshotFromRanking(
  ranking: { items: unknown; features: unknown; fetchedAt: Date },
  domain: string,
): SerpSnapshot {
  const items = toItems(ranking.items);
  return {
    measuredAt: ranking.fetchedAt.toISOString(),
    ownDomain: domain,
    ownRank: ownRankForDomain(items, domain),
    items,
    features: toFeatures(ranking.features),
  };
}

export async function getTrackedKeywordSnapshot(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
): Promise<SerpSnapshot | null> {
  const [tracked] = await db
    .select()
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, trackedKeywordCuid),
      ),
    )
    .limit(1);
  if (!tracked) return null;

  const [latest] = await db
    .select()
    .from(serpRankings)
    .where(eq(serpRankings.serpKeywordId, tracked.serpKeywordId))
    .orderBy(desc(serpRankings.date))
    .limit(1);
  if (!latest) return null;

  return buildSnapshotFromRanking(latest, domain);
}

export type RankHistoryRow = { date: string; rank: number | null };

export function aggregateRankHistory(rows: readonly RankHistoryRow[]) {
  const ranked = rows.filter(
    (r): r is { date: string; rank: number } => typeof r.rank === "number",
  );
  if (ranked.length === 0) {
    return {
      bestPosition: null,
      worstPosition: null,
      avgPosition: null,
      current: null,
      change: null,
    };
  }

  const sorted = [...ranked].sort((a, b) => a.date.localeCompare(b.date));
  const current = sorted[sorted.length - 1]!.rank;
  const previous = sorted.length > 1 ? sorted[sorted.length - 2]!.rank : null;

  return {
    bestPosition: Math.min(...ranked.map((r) => r.rank)),
    worstPosition: Math.max(...ranked.map((r) => r.rank)),
    avgPosition:
      Math.round(
        (ranked.reduce((sum, r) => sum + r.rank, 0) / ranked.length) * 100,
      ) / 100,
    current,
    change: previous !== null ? previous - current : null,
  };
}

/**
 * Detail aggregate for one tracked keyword: rank stats over the last 90 days
 * plus a best-effort GSC overlay (matched by normalized keyword text — no join
 * table, since GSC coverage of a tracked keyword is incidental, not guaranteed).
 */
export async function getTrackedKeywordDetail(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
): Promise<KeywordRankingDetail | null> {
  const [tracked] = await db
    .select()
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, trackedKeywordCuid),
      ),
    )
    .limit(1);
  if (!tracked) return null;

  const [unit] = await db
    .select()
    .from(serpKeywords)
    .where(eq(serpKeywords.id, tracked.serpKeywordId))
    .limit(1);
  if (!unit) return null;

  const rankingRows = await db
    .select()
    .from(serpRankings)
    .where(eq(serpRankings.serpKeywordId, unit.id))
    .orderBy(desc(serpRankings.date))
    .limit(90);

  const historyRows: RankHistoryRow[] = rankingRows.map((row) => ({
    date: row.date,
    rank: ownRankForDomain(toItems(row.items), domain),
  }));
  const agg = aggregateRankHistory(historyRows);
  const latest = rankingRows[0];

  const [volume] = await db
    .select()
    .from(keywordSearchVolume)
    .where(
      and(
        eq(keywordSearchVolume.normalizedKeyword, unit.normalizedKeyword),
        eq(keywordSearchVolume.locationCode, unit.locationCode),
        eq(keywordSearchVolume.languageCode, unit.languageCode),
      ),
    )
    .limit(1);

  // Best-effort GSC overlay: match by normalized keyword text within this project.
  const [keywordQuery] = await db
    .select()
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        eq(keywordQueries.normalizedQuery, unit.normalizedKeyword),
      ),
    )
    .limit(1);

  let gscAvgPosition: number | null = null;
  let gscClicks: number | null = null;
  let gscClicksChangePercent: number | null = null;
  if (keywordQuery) {
    // Scope the GSC overlay to this project's own properties only. gscDailyQuery
    // rows are keyed by projectGscPropertyId (not projectId), and matching by
    // query text alone would leak clicks/position from other tenants' properties
    // that happen to track the same query text.
    const propertyRows = await db
      .select({ id: projectGscProperties.id })
      .from(projectGscProperties)
      .where(eq(projectGscProperties.projectId, projectId));
    const propertyIds = propertyRows.map((p) => p.id);

    if (propertyIds.length > 0) {
      const since28 = new Date();
      since28.setUTCDate(since28.getUTCDate() - 28);
      const since56 = new Date();
      since56.setUTCDate(since56.getUTCDate() - 56);

      const recentRows = await db
        .select()
        .from(gscDailyQuery)
        .where(
          and(
            inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
            eq(gscDailyQuery.query, keywordQuery.query),
            gte(gscDailyQuery.date, since28.toISOString().slice(0, 10)),
          ),
        );
      const priorRows = await db
        .select()
        .from(gscDailyQuery)
        .where(
          and(
            inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
            eq(gscDailyQuery.query, keywordQuery.query),
            gte(gscDailyQuery.date, since56.toISOString().slice(0, 10)),
            lt(gscDailyQuery.date, since28.toISOString().slice(0, 10)),
          ),
        );

      if (recentRows.length > 0) {
        gscClicks = recentRows.reduce((sum, r) => sum + r.clicks, 0);
        const weightedPosition = recentRows.reduce(
          (sum, r) => sum + r.position * Math.max(r.impressions, 1),
          0,
        );
        const totalImpressions = recentRows.reduce(
          (sum, r) => sum + Math.max(r.impressions, 1),
          0,
        );
        gscAvgPosition =
          Math.round((weightedPosition / totalImpressions) * 100) / 100;
      }
      const priorClicks = priorRows.reduce((sum, r) => sum + r.clicks, 0);
      if (priorClicks > 0 && gscClicks !== null) {
        gscClicksChangePercent =
          Math.round(((gscClicks - priorClicks) / priorClicks) * 1000) / 10;
      }
    }
  }

  return {
    id: tracked.cuid,
    keyword: tracked.keyword,
    device: (unit.device === "mobile" ? "mobile" : "desktop") as SerpKeywordDevice,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    targetPageUrl: tracked.targetPageUrl ?? null,
    active: tracked.active,
    fetchFrequency: isSerpFetchFrequency(tracked.fetchFrequency)
      ? tracked.fetchFrequency
      : "medium",
    position: agg.current,
    bestPosition: agg.bestPosition,
    worstPosition: agg.worstPosition,
    avgPosition: agg.avgPosition,
    change: agg.change,
    features: latest ? toFeatures(latest.features) : [],
    searchVolume: volume?.searchVolume ?? null,
    gscAvgPosition,
    gscClicks,
    gscClicksChangePercent,
    lastMeasuredAt: latest ? latest.fetchedAt.toISOString() : null,
    pending: !latest,
  };
}

export async function updateTrackedKeyword(
  projectId: number,
  trackedKeywordCuid: string,
  patch: {
    active?: boolean;
    targetPageId?: string | null;
    groupId?: string | null;
    fetchFrequency?: string;
  },
): Promise<
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not_found"
        | "target_page_not_found"
        | "group_not_found"
        | "invalid_fetch_frequency";
    }
> {
  const [tracked] = await db
    .select({ id: trackedKeywords.id, serpKeywordId: trackedKeywords.serpKeywordId })
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, trackedKeywordCuid),
      ),
    )
    .limit(1);
  if (!tracked) return { ok: false, reason: "not_found" };

  const update: Partial<{
    active: boolean;
    targetPageId: number | null;
    targetPageUrl: string | null;
    groupId: number | null;
    fetchFrequency: SerpFetchFrequency;
  }> = {};

  if (patch.active !== undefined) {
    update.active = patch.active;
  }

  if (patch.fetchFrequency !== undefined) {
    if (!isSerpFetchFrequency(patch.fetchFrequency)) {
      return { ok: false, reason: "invalid_fetch_frequency" };
    }
    update.fetchFrequency = patch.fetchFrequency;
  }

  if (patch.targetPageId !== undefined) {
    if (patch.targetPageId === null) {
      update.targetPageId = null;
      update.targetPageUrl = null;
    } else {
      const [page] = await db
        .select({ id: pages.id, url: pages.url })
        .from(pages)
        .where(and(eq(pages.cuid, patch.targetPageId), eq(pages.projectId, projectId)))
        .limit(1);
      if (!page) return { ok: false, reason: "target_page_not_found" };
      update.targetPageId = page.id;
      update.targetPageUrl = page.url;
    }
  }

  if (patch.groupId !== undefined) {
    if (patch.groupId === null) {
      update.groupId = null;
    } else {
      const [group] = await db
        .select({ id: trackedKeywordGroups.id })
        .from(trackedKeywordGroups)
        .where(
          and(
            eq(trackedKeywordGroups.cuid, patch.groupId),
            eq(trackedKeywordGroups.projectId, projectId),
          ),
        )
        .limit(1);
      if (!group) return { ok: false, reason: "group_not_found" };
      update.groupId = group.id;
    }
  }

  if (Object.keys(update).length > 0) {
    await db
      .update(trackedKeywords)
      .set(update)
      .where(eq(trackedKeywords.id, tracked.id));
  }

  if (update.active !== undefined || update.fetchFrequency !== undefined) {
    await recomputeSerpKeywordFrequency(tracked.serpKeywordId);
  }

  return { ok: true };
}

/**
 * Build tracked-keyword DTOs for a project: the shared SERP is joined per
 * project by matching the project's own domain against the top-100. Position &
 * change are derived from the latest two measured days.
 */
export async function listTrackedKeywordDtos(
  projectId: number,
  domain: string,
): Promise<TrackedKeywordDto[]> {
  const [tracked, groups]: [TrackedRow[], Awaited<ReturnType<typeof loadTrackedKeywordGroupsWithRules>>] =
    await Promise.all([
      db
        .select()
        .from(trackedKeywords)
        .where(eq(trackedKeywords.projectId, projectId))
        .orderBy(desc(trackedKeywords.createdAt)),
      loadTrackedKeywordGroupsWithRules(projectId),
    ]);

  if (tracked.length === 0) return [];

  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];

  const keywordRows: SerpKeywordRow[] = await db
    .select()
    .from(serpKeywords)
    .where(inArray(serpKeywords.id, serpKeywordIds));
  const keywordById = new Map(keywordRows.map((k) => [k.id, k]));

  // Latest measured days per unit (fetch a small window, reduce in JS).
  const rankingRows = await db
    .select()
    .from(serpRankings)
    .where(inArray(serpRankings.serpKeywordId, serpKeywordIds))
    .orderBy(desc(serpRankings.date));

  const latestByKeyword = new Map<
    number,
    {
      current: (typeof rankingRows)[number] | null;
      previous: (typeof rankingRows)[number] | null;
    }
  >();
  for (const row of rankingRows) {
    const entry = latestByKeyword.get(row.serpKeywordId) ?? {
      current: null,
      previous: null,
    };
    if (!entry.current) entry.current = row;
    else if (!entry.previous) entry.previous = row;
    latestByKeyword.set(row.serpKeywordId, entry);
  }

  const normalizedKeywords = [
    ...new Set(keywordRows.map((k) => k.normalizedKeyword)),
  ];
  const volumeRows =
    normalizedKeywords.length > 0
      ? await db
          .select()
          .from(keywordSearchVolume)
          .where(
            inArray(keywordSearchVolume.normalizedKeyword, normalizedKeywords),
          )
      : [];
  const volumeByKey = new Map(
    volumeRows.map((v) => [
      `${v.normalizedKeyword}:${v.locationCode}:${v.languageCode}`,
      v,
    ]),
  );

  return tracked.map((row) => {
    const unit = keywordById.get(row.serpKeywordId);
    const ranking = latestByKeyword.get(row.serpKeywordId);
    const currentItem = ranking?.current
      ? ownItemForDomain(toItems(ranking.current.items), domain)
      : null;
    const currentRank = currentItem?.rank ?? null;
    const previousRank = ranking?.previous
      ? ownRankForDomain(toItems(ranking.previous.items), domain)
      : null;
    const change =
      currentRank !== null && previousRank !== null
        ? previousRank - currentRank
        : null;
    const volume = unit
      ? volumeByKey.get(
          `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
        )
      : undefined;
    const resolvedGroup = resolveTrackedKeywordGroup(
      row.normalizedKeyword,
      row.groupId,
      groups,
    );

    return {
      id: row.cuid,
      keyword: row.keyword,
      device: (unit?.device === "mobile"
        ? "mobile"
        : "desktop") as SerpKeywordDevice,
      locationCode: unit?.locationCode ?? DEFAULT_SERP_LOCATION_CODE,
      languageCode: unit?.languageCode ?? DEFAULT_SERP_LANGUAGE,
      source: row.source === "gsc" ? "gsc" : "manual",
      targetPageUrl: row.targetPageUrl ?? null,
      active: row.active,
      fetchFrequency: isSerpFetchFrequency(row.fetchFrequency)
        ? row.fetchFrequency
        : "medium",
      position: currentRank,
      change,
      features: ranking?.current ? toFeatures(ranking.current.features) : [],
      searchVolume: volume?.searchVolume ?? null,
      lastMeasuredAt: ranking?.current
        ? ranking.current.fetchedAt.toISOString()
        : null,
      pending: !ranking?.current,
      rankingUrl: currentItem?.url ?? null,
      groupId: resolvedGroup?.cuid ?? null,
      groupName: resolvedGroup?.name ?? null,
      // Manual pin takes priority in resolveTrackedKeywordGroup, so a non-null
      // resolvedGroup while row.groupId is set is always the pinned group (not
      // a rule match) — unless the pinned group itself was deleted, in which
      // case resolvedGroup is null and this correctly reports "not manual".
      groupIsManual: row.groupId !== null && resolvedGroup !== null,
    };
  });
}

export function mergeRankAndClicksByDate(
  rankDays: readonly { date: string; rank: number | null }[],
  clicksByDate: ReadonlyMap<string, number>,
): RankHistoryPoint[] {
  return rankDays.map((day) => ({
    date: day.date,
    exactRank: day.rank,
    gscClicks: clicksByDate.has(day.date) ? clicksByDate.get(day.date)! : null,
  }));
}

/**
 * Rank history for the chart: SERP is the backbone (every measured day gets a
 * point), GSC clicks are left-joined by date and left `null` (never 0) on days
 * GSC reported nothing — the chart must not interpolate across those gaps.
 */
export async function getTrackedKeywordHistory(
  projectId: number,
  domain: string,
  trackedKeywordCuid: string,
  days: number,
): Promise<RankHistoryPoint[] | null> {
  const [tracked] = await db
    .select()
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, trackedKeywordCuid),
      ),
    )
    .limit(1);
  if (!tracked) return null;

  const [unit] = await db
    .select()
    .from(serpKeywords)
    .where(eq(serpKeywords.id, tracked.serpKeywordId))
    .limit(1);
  if (!unit) return null;

  const since = new Date();
  since.setUTCDate(since.getUTCDate() - days);
  const sinceIso = since.toISOString().slice(0, 10);

  const rankingRows = await db
    .select()
    .from(serpRankings)
    .where(
      and(
        eq(serpRankings.serpKeywordId, unit.id),
        gte(serpRankings.date, sinceIso),
      ),
    )
    .orderBy(serpRankings.date);

  const rankDays = rankingRows.map((row) => ({
    date: row.date,
    rank: ownRankForDomain(toItems(row.items), domain),
  }));

  const [keywordQuery] = await db
    .select()
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, projectId),
        eq(keywordQueries.normalizedQuery, unit.normalizedKeyword),
      ),
    )
    .limit(1);

  const clicksByDate = new Map<string, number>();
  if (keywordQuery) {
    // Scope the GSC lookup to this project's own properties only. gscDailyQuery
    // rows are keyed by projectGscPropertyId (not projectId), and matching by
    // query text alone would leak clicks from other tenants' properties that
    // happen to track the same query text.
    const propertyRows = await db
      .select({ id: projectGscProperties.id })
      .from(projectGscProperties)
      .where(eq(projectGscProperties.projectId, projectId));
    const propertyIds = propertyRows.map((p) => p.id);

    if (propertyIds.length > 0) {
      const clickRows = await db
        .select()
        .from(gscDailyQuery)
        .where(
          and(
            inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
            eq(gscDailyQuery.query, keywordQuery.query),
            gte(gscDailyQuery.date, sinceIso),
          ),
        );
      for (const row of clickRows) {
        clicksByDate.set(
          row.date,
          (clicksByDate.get(row.date) ?? 0) + row.clicks,
        );
      }
    }
  }

  return mergeRankAndClicksByDate(rankDays, clicksByDate);
}

/**
 * Project-wide SERP trend for the rankings chart: one point per day that has
 * at least one measurement, aggregating own-domain rank across all active
 * tracked keywords. Purely SERP-sourced (serp_rankings) — no GSC data.
 */
export async function getProjectSerpTrend(
  projectId: number,
  domain: string,
  days: number,
): Promise<SerpTrendPoint[]> {
  const tracked = await db
    .select({ serpKeywordId: trackedKeywords.serpKeywordId })
    .from(trackedKeywords)
    .where(
      and(eq(trackedKeywords.projectId, projectId), eq(trackedKeywords.active, true)),
    );

  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  if (serpKeywordIds.length === 0) return [];

  const since = new Date();
  since.setUTCDate(since.getUTCDate() - days);
  const sinceIso = since.toISOString().slice(0, 10);

  const rows = await db
    .select({ date: serpRankings.date, items: serpRankings.items })
    .from(serpRankings)
    .where(
      and(
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, sinceIso),
      ),
    )
    .orderBy(serpRankings.date);

  const byDate = new Map<
    string,
    { measured: number; ranks: (number | null)[]; pagesTop3: Set<string>; pagesTop10: Set<string> }
  >();
  for (const row of rows) {
    const bucket =
      byDate.get(row.date) ??
      { measured: 0, ranks: [], pagesTop3: new Set(), pagesTop10: new Set() };
    bucket.measured += 1;
    const item = ownItemForDomain(toItems(row.items), domain);
    bucket.ranks.push(item?.rank ?? null);
    if (item && item.rank <= 10) bucket.pagesTop10.add(item.url);
    if (item && item.rank <= 3) bucket.pagesTop3.add(item.url);
    byDate.set(row.date, bucket);
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, bucket]) => {
      const rankedOnly = bucket.ranks.filter(
        (r): r is number => r !== null,
      );
      return {
        date,
        trackedCount: bucket.measured,
        rankingCount: rankedOnly.length,
        avgPosition:
          rankedOnly.length > 0
            ? Math.round(
                (rankedOnly.reduce((sum, r) => sum + r, 0) / rankedOnly.length) * 10,
              ) / 10
            : null,
        top1: rankedOnly.filter((r) => r <= 1).length,
        top3: rankedOnly.filter((r) => r <= 3).length,
        top10: rankedOnly.filter((r) => r <= 10).length,
        pagesTop3: bucket.pagesTop3.size,
        pagesTop10: bucket.pagesTop10.size,
        visibilityScore: visibilityScore(bucket.ranks),
      };
    });
}

export function summarizeRankings(
  keywords: readonly TrackedKeywordDto[],
): RankingsSummary {
  let positionSum = 0;
  let positionCount = 0;
  let top3 = 0;
  let top10 = 0;
  let improved = 0;
  let declined = 0;
  const pagesTop3 = new Set<string>();
  const pagesTop10 = new Set<string>();

  for (const k of keywords) {
    if (typeof k.position === "number") {
      positionSum += k.position;
      positionCount++;
      if (k.position <= 3) top3++;
      if (k.position <= 10) top10++;
      if (k.rankingUrl) {
        if (k.position <= 3) pagesTop3.add(k.rankingUrl);
        if (k.position <= 10) pagesTop10.add(k.rankingUrl);
      }
    }
    if (typeof k.change === "number") {
      if (k.change > 0) improved++;
      else if (k.change < 0) declined++;
    }
  }

  return {
    trackedCount: keywords.length,
    rankingCount: positionCount,
    avgPosition:
      positionCount > 0
        ? Math.round((positionSum / positionCount) * 100) / 100
        : null,
    top3,
    top10,
    improved,
    declined,
    pagesTop3: pagesTop3.size,
    pagesTop10: pagesTop10.size,
    visibilityScore: visibilityScore(keywords.map((k) => k.position)),
  };
}
