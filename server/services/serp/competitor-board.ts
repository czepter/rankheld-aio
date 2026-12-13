import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { subtractDaysIso } from "#server/utils/date-window";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import {
  competitorGapScore,
  shouldDownsampleToWeeks,
  weekStartIso,
} from "~~/shared/utils/competitor-board";
import { avgPosition } from "~~/shared/utils/serp-position";
import {
  carryForwardRankings,
  SERP_CARRY_LOOKBACK_DAYS,
} from "./carry-forward";
import {
  type CompareSitesPresence,
  summarizeCompareSites,
} from "./competitor-block-presence";
import { normalizeDomain } from "./competitors";
import { toItems, visibilityScore } from "./ranking-shapes";

/**
 * The competitors board. One scan of the ranking rows in the selected window
 * feeds all three zones, because computing them separately would repeat the
 * same expensive read two or three times.
 *
 * The project's own domain is a participant like any other: resolveCompetitor-
 * Ranking-style domain matching does not care whose domain it is, so no new
 * ranking maths is needed here, only a different reduction of the same rows.
 *
 * Ranking metrics and matrix positions both come from the LATEST measurement
 * of each keyword inside the window, so the two zones can never disagree.
 * `series` is the only part of the organic numbers that walks every measured
 * day; there a weekly or monthly keyword counts with its last result in between
 * (see ./carry-forward). `compareSites` counts only the real rows of the
 * window, and feeds nothing else.
 */

export type CompetitorBoardFilters = {
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
};

export type CompetitorBoardSeriesPoint = {
  date: string;
  visibility: number;
  avgPosition: number | null;
  coverage: number;
};

export type CompetitorBoardSeries = {
  domain: string;
  own: boolean;
  points: CompetitorBoardSeriesPoint[];
};

export type CompetitorBoardRankingRow = {
  id: string | null;
  domain: string;
  label: string | null;
  own: boolean;
  rank: number;
  visibility: number;
  visibilityDelta: number | null;
  avgPosition: number | null;
  coveragePct: number;
  overlapCount: number | null;
  compareSites: CompareSitesPresence;
};

export type CompetitorBoardMatrix = {
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    gapScore: number;
  }[];
  domains: string[];
  cells: (number | null)[][];
};

export type CompetitorBoard = {
  ownDomain: string;
  meta: {
    competitorCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  series: CompetitorBoardSeries[];
  ranking: CompetitorBoardRankingRow[];
  matrix: CompetitorBoardMatrix;
};

type Participant = {
  id: string | null;
  domain: string;
  label: string | null;
  own: boolean;
};
type KeywordMeta = {
  cuid: string;
  keyword: string;
  serpKeywordId: number;
  volume: number | null;
};
type Positions = Map<number, Map<string, number | null>>;

function emptyBoard(
  ownDomain: string,
  competitorCount: number,
): CompetitorBoard {
  return {
    ownDomain,
    meta: { competitorCount, keywordCount: 0, lastMeasuredAt: null },
    series: [],
    ranking: [],
    matrix: { keywords: [], domains: [], cells: [] },
  };
}

function rankFor(
  items: ReturnType<typeof toItems>,
  domain: string,
): number | null {
  const match = items.find((entry) => normalizeDomain(entry.domain) === domain);
  return match?.rank ?? null;
}

/**
 * Latest measurement per keyword inside the window, plus one series point per
 * measured day (or per ISO week once `shouldDownsampleToWeeks` says the
 * window is too wide for daily points). `weekStartIso` is only a grouping
 * key here — the emitted point still carries the real latest date seen
 * inside that week, not the Monday label, so a single-day window (or the
 * final partial week of a long one) reports its actual date rather than an
 * artificial one.
 */
function reduceWindow(
  rows: readonly { serpKeywordId: number; date: string; items: unknown }[],
  keywords: readonly KeywordMeta[],
  participants: readonly Participant[],
  bucketToWeeks: boolean,
) {
  const volumeByKeywordId = new Map(
    keywords.map((k) => [k.serpKeywordId, k.volume]),
  );

  const latestDateByKeyword = new Map<number, string>();
  const latest: Positions = new Map();
  // bucket key (day, or Monday-of-week when downsampled) -> keywordId -> domain -> rank
  const byBucket = new Map<string, Positions>();
  const bucketRepresentativeDate = new Map<string, string>();
  let lastMeasuredAt: string | null = null;

  for (const row of rows) {
    const items = toItems(row.items);
    const perDomain = new Map<string, number | null>();
    for (const participant of participants) {
      perDomain.set(participant.domain, rankFor(items, participant.domain));
    }

    const bucketKey = bucketToWeeks ? weekStartIso(row.date) : row.date;
    const bucket = byBucket.get(bucketKey) ?? new Map();
    bucket.set(row.serpKeywordId, perDomain);
    byBucket.set(bucketKey, bucket);
    const representative = bucketRepresentativeDate.get(bucketKey);
    if (!representative || row.date > representative) {
      bucketRepresentativeDate.set(bucketKey, row.date);
    }

    if (!lastMeasuredAt || row.date > lastMeasuredAt) lastMeasuredAt = row.date;

    const seen = latestDateByKeyword.get(row.serpKeywordId);
    if (!seen || row.date >= seen) {
      latestDateByKeyword.set(row.serpKeywordId, row.date);
      latest.set(row.serpKeywordId, perDomain);
    }
  }

  /**
   * Same volume-weighted CTR-curve score as the project's own visibility KPI
   * (visibilityScore), deliberately kept in sync so competitor and own
   * numbers stay directly comparable on the board — a design requirement,
   * not an oversight. Volume-weighted priority *also* drives the matrix's
   * gap score, computed separately from `keyword.volume`.
   */
  const summarize = (
    positions: Positions,
    domain: string,
    among: readonly KeywordMeta[] = keywords,
  ) => {
    const entries = among.map((keyword) => ({
      rank: positions.get(keyword.serpKeywordId)?.get(domain) ?? null,
      volume: volumeByKeywordId.get(keyword.serpKeywordId) ?? null,
    }));
    const ranked = entries.filter((entry) => entry.rank !== null);
    return {
      visibility: visibilityScore(entries).score,
      avgPosition: avgPosition(entries.map((entry) => entry.rank)).value,
      coveragePct:
        entries.length > 0
          ? Math.round((ranked.length / entries.length) * 1000) / 10
          : 0,
      overlapCount: ranked.length,
    };
  };

  const seriesByDomain = new Map<string, CompetitorBoardSeriesPoint[]>();
  for (const participant of participants)
    seriesByDomain.set(participant.domain, []);

  for (const bucketKey of [...byBucket.keys()].sort()) {
    const positions = byBucket.get(bucketKey) as Positions;
    const date = bucketRepresentativeDate.get(bucketKey) ?? bucketKey;
    // A series point speaks for the keywords measured in it. Counting the
    // others as not ranking would draw a drop on every day before a keyword
    // was added.
    const measured = keywords.filter((keyword) =>
      positions.has(keyword.serpKeywordId),
    );
    for (const participant of participants) {
      const summary = summarize(positions, participant.domain, measured);
      seriesByDomain.get(participant.domain)?.push({
        date,
        visibility: summary.visibility,
        avgPosition: summary.avgPosition,
        coverage: summary.coveragePct,
      });
    }
  }

  return { latest, lastMeasuredAt, seriesByDomain, summarize };
}

export async function buildCompetitorBoard(
  projectId: number,
  rootUrl: string,
  filters: CompetitorBoardFilters,
): Promise<CompetitorBoard> {
  const ownDomain = rootUrl ? normalizeDomain(rootUrl) : "";

  const [tracked, competitors] = await Promise.all([
    trackedKeywordRepo.listByProject(projectId),
    trackedCompetitorRepo.listByProject(projectId),
  ]);

  const participants: Participant[] = [
    { id: null, domain: ownDomain, label: null, own: true },
    ...competitors.map((row) => ({
      id: row.cuid,
      domain: normalizeDomain(row.domain),
      label: row.label,
      own: false,
    })),
  ];

  const active = tracked.filter((entry) => entry.active);
  if (active.length === 0) return emptyBoard(ownDomain, competitors.length);

  const serpKeywordIds = [
    ...new Set(active.map((entry) => entry.serpKeywordId)),
  ];
  const keywordRows = await serpKeywordRepo.findByIds(serpKeywordIds);
  const volumeRows = await serpKeywordRepo.findVolumesByNormalizedKeywords([
    ...new Set(keywordRows.map((row) => row.normalizedKeyword)),
  ]);
  const volumeByKey = new Map(
    volumeRows.map((row) => [
      `${row.normalizedKeyword}:${row.locationCode}:${row.languageCode}`,
      row.searchVolume,
    ]),
  );
  const keywordById = new Map(keywordRows.map((row) => [row.id, row]));

  const keywords: KeywordMeta[] = active.map((entry) => {
    const unit = keywordById.get(entry.serpKeywordId);
    return {
      cuid: entry.cuid,
      keyword: entry.keyword,
      serpKeywordId: entry.serpKeywordId,
      volume: unit
        ? (volumeByKey.get(
            `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
          ) ?? null)
        : null,
    };
  });

  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);
  const [rows, comparisonRows] = await Promise.all([
    serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange(
      serpKeywordIds,
      subtractDaysIso(filters.startDate, SERP_CARRY_LOOKBACK_DAYS),
      filters.endDate,
      projectId,
    ),
    serpRankingRepo.listDateItemsBySerpKeywordIdsInRange(
      serpKeywordIds,
      comparisonRange.startDate,
      comparisonRange.endDate,
      projectId,
    ),
  ]);

  const windowRows = rows.filter(
    (row) => row.date >= filters.startDate && row.date <= filters.endDate,
  );
  const current = reduceWindow(
    carryForwardRankings({
      rows,
      measurements: [],
      units: keywordRows,
      startDate: filters.startDate,
      endDate: filters.endDate,
    }).rows,
    keywords,
    participants,
    shouldDownsampleToWeeks(filters.startDate, filters.endDate),
  );
  const previous = reduceWindow(comparisonRows, keywords, participants, false);

  const ranking: CompetitorBoardRankingRow[] = participants
    .map((participant) => {
      const now = current.summarize(current.latest, participant.domain);
      const before = previous.summarize(previous.latest, participant.domain);
      return {
        id: participant.id,
        domain: participant.domain,
        label: participant.label,
        own: participant.own,
        rank: 0,
        visibility: now.visibility,
        visibilityDelta:
          before.overlapCount > 0
            ? Math.round((now.visibility - before.visibility) * 10) / 10
            : null,
        avgPosition: now.avgPosition,
        coveragePct: now.coveragePct,
        overlapCount: participant.own ? null : now.overlapCount,
        compareSites: summarizeCompareSites(windowRows, participant.domain),
      };
    })
    .sort((left, right) => right.visibility - left.visibility)
    .map((row, index) => ({ ...row, rank: index + 1 }));

  const domains = participants.map((participant) => participant.domain);
  const scored = keywords.map((keyword) => {
    const perDomain = current.latest.get(keyword.serpKeywordId);
    const cells = domains.map((domain) => perDomain?.get(domain) ?? null);
    return {
      cuid: keyword.cuid,
      keyword: keyword.keyword,
      volume: keyword.volume,
      gapScore: competitorGapScore(
        cells[0] ?? null,
        cells.slice(1),
        keyword.volume,
      ),
      cells,
    };
  });
  scored.sort((left, right) => right.gapScore - left.gapScore);

  return {
    ownDomain,
    meta: {
      competitorCount: competitors.length,
      keywordCount: keywords.length,
      lastMeasuredAt: current.lastMeasuredAt,
    },
    series: participants.map((participant) => ({
      domain: participant.domain,
      own: participant.own,
      points: current.seriesByDomain.get(participant.domain) ?? [],
    })),
    ranking,
    matrix: {
      domains,
      keywords: scored.map(({ cuid, keyword, volume, gapScore }) => ({
        cuid,
        keyword,
        volume,
        gapScore,
      })),
      cells: scored.map((entry) => entry.cells),
    },
  };
}
