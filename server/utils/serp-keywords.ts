import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  keywordSearchVolume,
  serpKeywords,
  serpRankings,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import {
  isSerpKeywordDevice,
  normalizeSerpKeyword,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";
import type {
  RankingsSummary,
  SerpFeatureFlag,
  SerpResultItem,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";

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
 * Create project-scoped tracked keywords, deduplicating onto shared technical
 * units. Returns the affected serp_keyword ids so the caller can enqueue a first
 * measurement.
 */
export async function createTrackedKeywords(
  projectId: number,
  keywords: readonly string[],
  opts?: { locationCode?: number; languageCode?: string; device?: string },
): Promise<CreateTrackedKeywordsResult> {
  const unit = resolveUnitInput(opts);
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
      })
      .onConflictDoNothing({
        target: [trackedKeywords.projectId, trackedKeywords.serpKeywordId],
      })
      .returning({ id: trackedKeywords.id });

    if (insertedTracked) {
      created++;
      serpKeywordIds.push(serpKeyword.id);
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
 * Build tracked-keyword DTOs for a project: the shared SERP is joined per
 * project by matching the project's own domain against the top-100. Position &
 * change are derived from the latest two measured days.
 */
export async function listTrackedKeywordDtos(
  projectId: number,
  domain: string,
): Promise<TrackedKeywordDto[]> {
  const tracked: TrackedRow[] = await db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, projectId))
    .orderBy(desc(trackedKeywords.createdAt));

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
    const currentRank = ranking?.current
      ? ownRankForDomain(toItems(ranking.current.items), domain)
      : null;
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
      position: currentRank,
      change,
      features: ranking?.current ? toFeatures(ranking.current.features) : [],
      searchVolume: volume?.searchVolume ?? null,
      lastMeasuredAt: ranking?.current
        ? ranking.current.fetchedAt.toISOString()
        : null,
      pending: !ranking?.current,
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

  for (const k of keywords) {
    if (typeof k.position === "number") {
      positionSum += k.position;
      positionCount++;
      if (k.position <= 3) top3++;
      if (k.position <= 10) top10++;
    }
    if (typeof k.change === "number") {
      if (k.change > 0) improved++;
      else if (k.change < 0) declined++;
    }
  }

  return {
    trackedCount: keywords.length,
    avgPosition:
      positionCount > 0
        ? Math.round((positionSum / positionCount) * 100) / 100
        : null,
    top3,
    top10,
    improved,
    declined,
  };
}
