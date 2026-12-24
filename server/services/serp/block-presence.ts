import * as serpKeywordFrequencyChangeRepo from "#server/repositories/serp-keyword-frequency-change.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { subtractDaysIso } from "#server/utils/date-window";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import type {
  SerpBlockOverview,
  SerpBlockSummary,
} from "~~/shared/types/serp-blocks";
import {
  blockPresence,
  SERP_BLOCKS,
  type SerpBlock,
  type SerpBlockPresence,
  type SerpOwnIdentity,
} from "~~/shared/utils/serp-blocks";
import {
  carryForwardRankings,
  SERP_CARRY_LOOKBACK_DAYS,
} from "./carry-forward";
import { toFeatureItems, toFeatures } from "./ranking-shapes";

type BlockRow = {
  serpKeywordId: number;
  date: string;
  features: unknown;
  featureItems: unknown;
};

type Presence = Record<SerpBlock, SerpBlockPresence>;

export type BlockDay = {
  date: string;
  /** By technical unit id. */
  units: Map<number, Presence>;
  /** A unit was due that day and delivered no SERP. */
  incomplete: boolean;
};

/** Pure: the presence of every unit on every measured day, oldest first. */
export function buildBlockDays(
  rows: readonly BlockRow[],
  measurements: readonly { serpKeywordId: number; date: string }[],
  identity: SerpOwnIdentity,
): BlockDay[] {
  const days = new Map<string, BlockDay>();
  const dayFor = (date: string) => {
    let day = days.get(date);
    if (!day) {
      day = { date, units: new Map(), incomplete: false };
      days.set(date, day);
    }
    return day;
  };

  for (const row of rows) {
    const parsed = {
      features: toFeatures(row.features),
      featureItems: toFeatureItems(row.featureItems),
    };
    dayFor(row.date).units.set(
      row.serpKeywordId,
      Object.fromEntries(
        SERP_BLOCKS.map((block) => [
          block,
          blockPresence(block, parsed, identity),
        ]),
      ) as Presence,
    );
  }
  for (const measurement of measurements) {
    const day = dayFor(measurement.date);
    if (!day.units.has(measurement.serpKeywordId)) day.incomplete = true;
  }

  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function count(day: BlockDay, block: SerpBlock) {
  let shown = 0;
  let own = 0;
  let unknown = 0;
  for (const presence of day.units.values()) {
    const { state } = presence[block];
    if (state === "none") continue;
    shown += 1;
    if (state === "in") own += 1;
    if (state === "unknown") unknown += 1;
  }
  return { shown, own, unknown };
}

function topOther(day: BlockDay, block: SerpBlock) {
  const keywords = new Map<string, number>();
  for (const presence of day.units.values()) {
    for (const label of presence[block].others) {
      keywords.set(label, (keywords.get(label) ?? 0) + 1);
    }
  }
  const [first] = [...keywords].sort(
    ([a, x], [b, y]) => y - x || a.localeCompare(b),
  );
  return first ? { label: first[0], keywords: first[1] } : null;
}

const latestMeasured = (days: readonly BlockDay[]) =>
  days.findLast((day) => day.units.size > 0) ?? null;

/** Pure: the newest measured day, its change and the course of the window. */
export function summarizeBlocks(
  days: readonly BlockDay[],
  comparisonDays: readonly BlockDay[],
): SerpBlockSummary[] {
  const latest = latestMeasured(days);
  if (!latest) return [];
  const before = latestMeasured(comparisonDays);

  return SERP_BLOCKS.flatMap((block) => {
    const now = count(latest, block);
    if (now.shown === 0) return [];
    const then = before ? count(before, block) : null;
    return [
      {
        block,
        ...now,
        /* An unrecorded keyword on either side would read as a gain or loss. */
        delta:
          then && then.unknown === 0 && now.unknown === 0
            ? now.own - then.own
            : null,
        trend: days.map((day) => {
          const value = count(day, block);
          return day.incomplete || value.unknown > 0 ? null : value.own;
        }),
        top: topOther(latest, block),
      },
    ];
  }).sort((a, b) => b.shown - a.shown);
}

async function loadBlockDays(
  projectId: number,
  serpKeywordIds: number[],
  identity: SerpOwnIdentity,
  startDate: string,
  endDate: string,
): Promise<BlockDay[]> {
  const from = subtractDaysIso(startDate, SERP_CARRY_LOOKBACK_DAYS);
  const [rows, measurements, units, frequencyChanges] = await Promise.all([
    serpRankingRepo.listDateBlocksBySerpKeywordIdsInRange(
      serpKeywordIds,
      from,
      endDate,
      projectId,
    ),
    serpMeasurementRepo.listByUnitsInRange(
      serpKeywordIds,
      from,
      endDate,
      projectId,
    ),
    serpKeywordRepo.findByIds(serpKeywordIds),
    serpKeywordFrequencyChangeRepo.listSince(serpKeywordIds, startDate),
  ]);
  const filled = carryForwardRankings({
    rows,
    measurements,
    units,
    frequencyChanges,
    startDate,
    endDate,
  });
  return buildBlockDays(filled.rows, filled.measurements, identity);
}

/**
 * Presence in the SERP blocks across a project's keywords. The counts cover
 * active trackings; the per-keyword states cover every tracking, so the matrix
 * can sit next to the full keyword list.
 */
export async function getProjectBlockOverview(
  projectId: number,
  identity: SerpOwnIdentity,
  filters: { startDate: string; endDate: string; compare: "previous" | "year" },
): Promise<SerpBlockOverview> {
  const tracked =
    await trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(projectId);
  const needsBusinessName = !identity.businessName;
  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  if (serpKeywordIds.length === 0) {
    return { measuredOn: null, needsBusinessName, blocks: [], keywords: [] };
  }

  const comparison = getProjectPerformanceComparisonDateRange(filters);
  const [days, comparisonDays] = await Promise.all([
    loadBlockDays(
      projectId,
      serpKeywordIds,
      identity,
      filters.startDate,
      filters.endDate,
    ),
    loadBlockDays(
      projectId,
      serpKeywordIds,
      identity,
      comparison.startDate,
      comparison.endDate,
    ),
  ]);

  const latest = latestMeasured(days);
  const active = new Set(
    tracked.filter((t) => t.active).map((t) => t.serpKeywordId),
  );
  const onlyActive = (list: BlockDay[]) =>
    list.map((day) => ({
      ...day,
      units: new Map([...day.units].filter(([id]) => active.has(id))),
    }));

  return {
    measuredOn: latest?.date ?? null,
    needsBusinessName,
    blocks: summarizeBlocks(onlyActive(days), onlyActive(comparisonDays)),
    keywords: tracked.flatMap((row) => {
      const presence = latest?.units.get(row.serpKeywordId);
      if (!presence) return [];
      return [
        {
          id: row.cuid,
          states: Object.fromEntries(
            SERP_BLOCKS.map((block) => [block, presence[block].state]),
          ) as SerpBlockOverview["keywords"][number]["states"],
        },
      ];
    }),
  };
}
