import * as serpKeywordFrequencyChangeRepo from "#server/repositories/serp-keyword-frequency-change.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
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
import { loadCoverage, type CoverageOf } from "./coverage";
import { serpDepthOfProject } from "./depth";
import { projectDomain } from "./constants";
import { completeOwnPositions, ownPositionDomain } from "./own-positions";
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
  /** Per cell: the list ended early without the domain (RANKH-115). */
  unknown: boolean[][];
};

export type CompetitorBoard = {
  ownDomain: string;
  meta: {
    competitorCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
    /** The depth this project measures at. */
    measurementDepth: number;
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
  measurementDepth: number,
): CompetitorBoard {
  return {
    ownDomain,
    meta: {
      competitorCount,
      keywordCount: 0,
      lastMeasuredAt: null,
      measurementDepth,
    },
    series: [],
    ranking: [],
    matrix: { keywords: [], domains: [], cells: [], unknown: [] },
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
  rows: readonly {
    serpKeywordId: number;
    date: string;
    /** The day a carried row was measured on; its coverage is that day's. */
    measuredOn?: string;
    items: unknown;
    seResultsCount: number | null;
  }[],
  keywords: readonly KeywordMeta[],
  participants: readonly Participant[],
  bucketToWeeks: boolean,
  coverage: CoverageOf,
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
    // No entry: missing from a list that ended early, so unknown (RANKH-115).
    const { complete } = coverage({
      serpKeywordId: row.serpKeywordId,
      date: row.measuredOn ?? row.date,
      resultCount: items.length,
      seResultsCount: row.seResultsCount,
    });
    const perDomain = new Map<string, number | null>();
    for (const participant of participants) {
      const rank = rankFor(items, participant.domain);
      if (rank !== null || complete) perDomain.set(participant.domain, rank);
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
    const entries = among
      .filter((keyword) => {
        const perDomain = positions.get(keyword.serpKeywordId);
        return !perDomain || perDomain.has(domain);
      })
      .map((keyword) => ({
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
      /* False when every keyword's position is unknown. */
      known: entries.length > 0,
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
      if (!summary.known) continue;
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

async function loadKeywordMeta(
  active: readonly {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
  }[],
) {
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
  return { serpKeywordIds, keywordRows, keywords };
}

/** current - previous; null when the domain stood nowhere in the period before. */
export const visibilityChange = (
  now: number,
  before: number,
  rankedBefore: boolean,
) => (rankedBefore ? Math.round((now - before) * 10) / 10 : null);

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
  if (active.length === 0) {
    const depth = await serpDepthOfProject(projectId);
    return emptyBoard(ownDomain, competitors.length, depth);
  }

  const { serpKeywordIds, keywordRows, keywords } =
    await loadKeywordMeta(active);

  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);
  const lookbackStart = subtractDaysIso(
    filters.startDate,
    SERP_CARRY_LOOKBACK_DAYS,
  );
  const [
    rows,
    comparisonRows,
    frequencyChanges,
    { coverage, measurementDepth },
    { coverage: comparisonCoverage },
  ] = await Promise.all([
    serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange(
      serpKeywordIds,
      lookbackStart,
      filters.endDate,
      projectId,
    ),
    serpRankingRepo.listDateItemsBySerpKeywordIdsInRange(
      serpKeywordIds,
      comparisonRange.startDate,
      comparisonRange.endDate,
      projectId,
    ),
    serpKeywordFrequencyChangeRepo.listSince(serpKeywordIds, filters.startDate),
    loadCoverage(projectId, serpKeywordIds, lookbackStart, filters.endDate),
    loadCoverage(
      projectId,
      serpKeywordIds,
      comparisonRange.startDate,
      comparisonRange.endDate,
    ),
  ]);

  const windowRows = rows.filter(
    (row) => row.date >= filters.startDate && row.date <= filters.endDate,
  );
  const current = reduceWindow(
    carryForwardRankings({
      rows: rows.map((row) => ({ ...row, measuredOn: row.date })),
      measurements: [],
      units: keywordRows,
      frequencyChanges,
      startDate: filters.startDate,
      endDate: filters.endDate,
    }).rows,
    keywords,
    participants,
    shouldDownsampleToWeeks(filters.startDate, filters.endDate),
    coverage,
  );
  const previous = reduceWindow(
    comparisonRows,
    keywords,
    participants,
    false,
    comparisonCoverage,
  );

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
        visibilityDelta: visibilityChange(
          now.visibility,
          before.visibility,
          before.overlapCount > 0 && now.known,
        ),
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
    const unknown = domains.map(
      (domain) => perDomain !== undefined && !perDomain.has(domain),
    );
    return {
      cuid: keyword.cuid,
      keyword: keyword.keyword,
      volume: keyword.volume,
      /* Nobody knows how far behind an unknown own page is: no gap. */
      gapScore: unknown[0]
        ? 0
        : competitorGapScore(cells[0] ?? null, cells.slice(1), keyword.volume),
      cells,
      unknown,
    };
  });
  scored.sort((left, right) => right.gapScore - left.gapScore);

  return {
    ownDomain,
    meta: {
      competitorCount: competitors.length,
      keywordCount: keywords.length,
      lastMeasuredAt: current.lastMeasuredAt,
      measurementDepth,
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
      unknown: scored.map((entry) => entry.unknown),
    },
  };
}

/**
 * The board's visibility figures without its comparison window and without a
 * top 100 per keyword and day:
 *
 * - `shares`: the `visibility` column of the ranking, most visible first;
 *   empty without a measurement in the window. `ranked` says whether the
 *   domain stood on any of those pages.
 * - `ownByDay`: the own domain's series, one value per measured day.
 *
 * The own domain is read from the stored own positions. Those also count
 * subdomains, the board does not: only such a day needs its items.
 *
 * `lookbackDays: 0` reads the window alone, as the board reads the one it
 * compares with.
 */
export async function getVisibilityFigures(
  projectId: number,
  rootUrl: string,
  startDate: string,
  endDate: string,
  { lookbackDays = SERP_CARRY_LOOKBACK_DAYS }: { lookbackDays?: number } = {},
): Promise<{
  shares: {
    domain: string;
    own: boolean;
    visibility: number;
    ranked: boolean;
    /** False when the position is unknown on every keyword. */
    known: boolean;
  }[];
  ownByDay: Map<string, number>;
}> {
  const [tracked, competitors] = await Promise.all([
    trackedKeywordRepo.listByProject(projectId),
    trackedCompetitorRepo.listByProject(projectId),
  ]);
  const active = tracked.filter((entry) => entry.active);
  if (active.length === 0) return { shares: [], ownByDay: new Map() };
  const { serpKeywordIds, keywordRows, keywords } =
    await loadKeywordMeta(active);

  const ownDomain = rootUrl ? normalizeDomain(rootUrl) : "";
  const positionDomain = ownPositionDomain(projectDomain(rootUrl));
  const [days, frequencyChanges, { coverage }] = await Promise.all([
    serpOwnPositionRepo
      .listRange(
        serpKeywordIds,
        positionDomain,
        subtractDaysIso(startDate, lookbackDays),
        endDate,
        projectId,
      )
      .then((found) => completeOwnPositions(found, positionDomain, projectId)),
    serpKeywordFrequencyChangeRepo.listSince(serpKeywordIds, startDate),
    loadCoverage(
      projectId,
      serpKeywordIds,
      subtractDaysIso(startDate, lookbackDays),
      endDate,
    ),
  ]);
  /* The day a carried row was measured on says where its items are. */
  const { rows } = carryForwardRankings({
    rows: days.map(
      ({ serpKeywordId, date, resultCount, seResultsCount, own }) => ({
        serpKeywordId,
        date,
        measuredOn: date,
        resultCount,
        seResultsCount,
        own,
      }),
    ),
    measurements: [],
    units: keywordRows,
    frequencyChanges,
    startDate,
    endDate,
  });
  if (rows.length === 0) return { shares: [], ownByDay: new Map() };

  const sourceKey = (row: { serpKeywordId: number; measuredOn: string }) =>
    `${row.serpKeywordId}|${row.measuredOn}`;
  /* The best hit is a subdomain's: the domain itself may stand further down. */
  const onSubdomain = (row: (typeof rows)[number]) =>
    row.own.url !== null && normalizeDomain(row.own.url) !== ownDomain;
  const subdomainDays = new Map(
    rows.filter(onSubdomain).map((row) => [sourceKey(row), row]),
  );
  const exactRanks = new Map(
    (
      await serpRankingRepo.listItemsByUnitDates(
        [...subdomainDays.values()].map((row) => ({
          serpKeywordId: row.serpKeywordId,
          date: row.measuredOn,
        })),
        projectId,
      )
    ).map((row) => [
      `${row.serpKeywordId}|${row.date}`,
      rankFor(toItems(row.items), ownDomain),
    ]),
  );
  const ranksByDay = new Map<string, Map<number, number | null>>();
  const completeSource = (row: (typeof rows)[number]) =>
    coverage({ ...row, date: row.measuredOn }).complete;
  for (const row of rows) {
    const rank = onSubdomain(row)
      ? (exactRanks.get(sourceKey(row)) ?? null)
      : row.own.rank;
    if (rank === null && !completeSource(row)) continue;
    const ranks = ranksByDay.get(row.date) ?? new Map<number, number | null>();
    ranks.set(row.serpKeywordId, rank);
    ranksByDay.set(row.date, ranks);
  }
  /* As in the board: a day speaks for the keywords measured on it. */
  const ownByDay = new Map(
    [...ranksByDay].map(([date, ranks]) => [
      date,
      visibilityScore(
        keywords
          .filter((keyword) => ranks.has(keyword.serpKeywordId))
          .map((keyword) => ({
            rank: ranks.get(keyword.serpKeywordId) ?? null,
            volume: keyword.volume,
          })),
      ).score,
    ]),
  );

  /* Oldest first, so the newest row of each keyword stays. */
  const newest = new Map(rows.map((row) => [row.serpKeywordId, row]));
  const serps = await serpRankingRepo.listItemsByUnitDates(
    [...newest.values()].map((row) => ({
      serpKeywordId: row.serpKeywordId,
      date: row.measuredOn,
    })),
    projectId,
  );
  const itemsByKeyword = new Map(
    serps.map((row) => [row.serpKeywordId, toItems(row.items)]),
  );

  const share = (domain: string, own: boolean) => {
    const entries = keywords.flatMap((keyword) => {
      const rank = rankFor(
        itemsByKeyword.get(keyword.serpKeywordId) ?? [],
        domain,
      );
      const source = newest.get(keyword.serpKeywordId);
      return rank === null && source && !completeSource(source)
        ? []
        : [{ rank, volume: keyword.volume }];
    });
    return {
      domain,
      own,
      visibility: visibilityScore(entries).score,
      ranked: entries.some((entry) => entry.rank !== null),
      known: entries.length > 0,
    };
  };
  const shares = [
    share(ownDomain, true),
    ...competitors.map((row) => share(normalizeDomain(row.domain), false)),
  ].sort((left, right) => right.visibility - left.visibility);
  return { shares, ownByDay };
}
