import * as serpKeywordFrequencyChangeRepo from "#server/repositories/serp-keyword-frequency-change.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { addDaysIso, subtractDaysIso } from "#server/utils/date-window";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import {
  competitorGapScore,
  shouldDownsampleToWeeks,
  weekStartIso,
} from "~~/shared/utils/competitor-board";
import { completeDayPair, lastCompleteDay } from "~~/shared/utils/complete-day";
import type { SerpGapDay, SerpGapReason } from "~~/shared/types/serp-rankings";
import {
  carryForwardRankings,
  SERP_CARRY_LOOKBACK_DAYS,
} from "./carry-forward";
import {
  type CompareSitesPresence,
  summarizeCompareSites,
} from "./competitor-block-presence";
import { normalizeDomain } from "./competitors";
import {
  loadComparisonCoverage,
  loadCoverage,
  type CoverageMeasurement,
  type CoverageOf,
} from "./coverage";
import { serpDepthOfProject } from "./depth";
import {
  buildDomainDays,
  buildDomainDaysWithGaps,
  type DayRanks,
  type DomainDay,
} from "./domain-days";
import { competitorGapReasons } from "./gap-reasons";
import { projectDomain } from "./constants";
import { completeOwnPositions, ownPositionDomain } from "./own-positions";
import { toItems } from "./ranking-shapes";

/**
 * The competitors board. One scan of the ranking rows in the selected window
 * feeds all three zones, because computing them separately would repeat the
 * same expensive read two or three times.
 *
 * The project's own domain is a participant like any other: resolveCompetitor-
 * Ranking-style domain matching does not care whose domain it is, so no new
 * ranking maths is needed here, only a different reduction of the same rows.
 *
 * Ranking metrics come from the newest day of the window on which the own
 * position is known on every keyword (`meta.asOf`); matrix positions from the
 * LATEST measurement of each keyword. A domain whose position is unknown on any
 * keyword of a day has no figures for it, only a gap (RANKH-138). A day that is
 * incomplete for the own domain is a gap in every series, because the ranking
 * does not speak for it either (RANKH-144). On every
 * measured day a weekly or monthly keyword counts with its last result in
 * between (see ./carry-forward). `compareSites` counts only the real rows of
 * the window, and feeds nothing else.
 */

export type CompetitorBoardFilters = {
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
};

export type CompetitorBoardOptions = {
  includeMatrix?: boolean;
};

export type CompetitorBoardSeriesPoint = {
  date: string;
  /**
   * All three are null, a gap, on a day with an unknown position of this
   * domain or of the own one.
   */
  visibility: number | null;
  avgPosition: number | null;
  coverage: number | null;
};

export type CompetitorBoardSeries = {
  domain: string;
  own: boolean;
  points: CompetitorBoardSeriesPoint[];
  /**
   * Why each point without figures has none (RANKH-160): a competitor's
   * series names the own domain's reasons on a day blank for it, then its own.
   */
  gaps?: SerpGapDay[];
};

export type CompetitorBoardRankingRow = {
  id: string | null;
  domain: string;
  label: string | null;
  own: boolean;
  /** Null without a visibility to rank by. */
  rank: number | null;
  /** Null when unknown on `meta.asOf`, or without such a day. */
  visibility: number | null;
  visibilityDelta: number | null;
  avgPosition: number | null;
  coveragePct: number | null;
  overlapCount: number | null;
  /** Keywords ranked and measured on `meta.asOf`; null when unknown. */
  rankedCount: number | null;
  keywordCount: number | null;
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
  /**
   * Per keyword: how far its latest list was checked; a domain missing from
   * it is not in the top that far (RANKH-169). Null when not recorded.
   */
  checkedDepth?: (number | null)[];
};

export type CompetitorBoard = {
  ownDomain: string;
  meta: {
    competitorCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
    /** The day the figures speak for; null without a complete one. */
    asOf: string | null;
    /** The depth this project measures at. */
    measurementDepth: number;
  };
  series: CompetitorBoardSeries[];
  ranking: CompetitorBoardRankingRow[];
  matrix: CompetitorBoardMatrix;
  /** The own position per keyword measured on `meta.asOf`. */
  ownOnDay: { volume: number | null; position: number | null }[];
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

function emptyMatrix(): CompetitorBoardMatrix {
  return {
    domains: [],
    keywords: [],
    cells: [],
    unknown: [],
    checkedDepth: [],
  };
}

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
      asOf: null,
      measurementDepth,
    },
    series: [],
    ranking: [],
    matrix: emptyMatrix(),
    ownOnDay: [],
  };
}

function rankFor(
  items: ReturnType<typeof toItems>,
  domain: string,
): number | null {
  const match = items.find((entry) => normalizeDomain(entry.domain) === domain);
  return match?.rank ?? null;
}

const DOMAIN_CACHE_LIMIT = 50_000;

/**
 * First-seen rank per normalized domain for one SERP list. Preserves the
 * first-match semantics of `items.find((e) => normalizeDomain(e.domain) === d)`
 * in a single O(I) pass instead of re-normalizing every item per participant.
 * An optional per-request `domainCache` avoids repeatedly parsing identical
 * hostnames across thousands of keyword × day rows.
 */
export function firstRankByDomain(
  items: ReturnType<typeof toItems>,
  domainCache?: Map<string, string>,
): Map<string, number | null> {
  const byDomain = new Map<string, number | null>();
  for (const entry of items) {
    const raw = entry.domain;
    let domain = domainCache?.get(raw);
    if (domain === undefined) {
      domain = normalizeDomain(raw);
      if (domainCache && domainCache.size < DOMAIN_CACHE_LIMIT) {
        domainCache.set(raw, domain);
      }
    }
    if (!byDomain.has(domain)) byDomain.set(domain, entry.rank ?? null);
  }
  return byDomain;
}

/** The positions of the given domains in each stored list. */
export function rankRows(
  rows: readonly {
    serpKeywordId: number;
    date: string;
    items: unknown;
    seResultsCount: number | null;
  }[],
  domains: readonly string[],
  coverage: CoverageOf,
  domainCache: Map<string, string> | undefined = domains.length > 0
    ? new Map<string, string>()
    : undefined,
): DayRanks[] {
  return rows.map((row) => {
    const items = toItems(row.items);
    // No entry: missing from a list that ended early, so unknown (RANKH-115).
    const { complete, checkedDepth } = coverage({
      serpKeywordId: row.serpKeywordId,
      date: row.date,
      resultCount: items.length,
      seResultsCount: row.seResultsCount,
    });
    const byDomain =
      domains.length > 0 ? firstRankByDomain(items, domainCache) : null;
    const ranks = new Map<string, number | null>();
    for (const domain of domains) {
      const rank = byDomain?.get(domain) ?? null;
      if (rank !== null || complete) ranks.set(domain, rank);
    }
    return {
      serpKeywordId: row.serpKeywordId,
      date: row.date,
      ranks,
      checkedDepth,
    };
  });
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
  options: CompetitorBoardOptions = {},
): Promise<CompetitorBoard> {
  const includeMatrix = options.includeMatrix ?? true;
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
  const comparisonLookbackStart = subtractDaysIso(
    comparisonRange.startDate,
    SERP_CARRY_LOOKBACK_DAYS,
  );
  // Reuse the comparison query's rows for the overlapping part of the current
  // lookback only when the comparison window ends strictly before the current
  // window (so `featureItems` are never dropped for any day inside
  // `[filters.startDate, filters.endDate]`).
  const canReuseComparisonLookback =
    comparisonRange.endDate >= lookbackStart &&
    comparisonRange.endDate < filters.startDate;
  const currentQueryStart = canReuseComparisonLookback
    ? addDaysIso(comparisonRange.endDate, 1)
    : lookbackStart;
  const [
    rows,
    comparisonRows,
    frequencyChanges,
    {
      measurementDepth,
      current: { coverage, measurements },
      comparison: {
        coverage: comparisonCoverage,
        measurements: comparisonMeasurements,
      },
    },
  ] = await Promise.all([
    serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange(
      serpKeywordIds,
      currentQueryStart,
      filters.endDate,
      projectId,
    ),
    serpRankingRepo.listDateItemsBySerpKeywordIdsInRange(
      serpKeywordIds,
      comparisonLookbackStart,
      comparisonRange.endDate,
      projectId,
    ),
    // From the comparison window on: its carried days need the switches too.
    serpKeywordFrequencyChangeRepo.listSince(
      serpKeywordIds,
      comparisonRange.startDate,
    ),
    loadComparisonCoverage(
      projectId,
      serpKeywordIds,
      { from: lookbackStart, to: filters.endDate },
      { from: comparisonLookbackStart, to: comparisonRange.endDate },
    ),
  ]);

  const windowRows = rows.filter(
    (row) => row.date >= filters.startDate && row.date <= filters.endDate,
  );
  const domainList = participants.map((participant) => participant.domain);

  const domainCache = new Map<string, string>();
  const rankedComparison = rankRows(
    comparisonRows,
    domainList,
    comparisonCoverage,
    domainCache,
  );
  const rankedCurrent = canReuseComparisonLookback
    ? [
        ...rankedComparison.filter((row) => row.date >= lookbackStart),
        ...rankRows(rows, domainList, coverage, domainCache),
      ]
    : rankRows(rows, domainList, coverage, domainCache);
  const carriedCurrentRows = carryForwardRankings({
    rows: rankedCurrent,
    measurements,
    units: keywordRows,
    frequencyChanges,
    startDate: filters.startDate,
    endDate: filters.endDate,
  }).rows;

  // Matrix: the latest state of each keyword; lastMeasuredAt is always computed
  // even when the matrix payload is omitted (callers rely on meta.lastMeasuredAt).
  const latest = includeMatrix
    ? new Map<number, ReadonlyMap<string, number | null>>()
    : null;
  const latestDepth = includeMatrix ? new Map<number, number | null>() : null;
  let lastMeasuredAt: string | null = null;
  for (const row of carriedCurrentRows) {
    if (latest && latestDepth) {
      latest.set(row.serpKeywordId, row.ranks);
      latestDepth.set(row.serpKeywordId, row.checkedDepth ?? null);
    }
    if (!lastMeasuredAt || row.date > lastMeasuredAt) lastMeasuredAt = row.date;
  }

  const withGapsOf = (
    window: { startDate: string; endDate: string },
    ranked: DayRanks[],
    measured: readonly CoverageMeasurement[],
  ) =>
    new Map(
      participants.map((participant) => [
        participant.domain,
        buildDomainDaysWithGaps({
          ...window,
          rows: ranked,
          measurements: measured,
          units: keywordRows,
          frequencyChanges,
          keywords,
          domain: participant.domain,
        }),
      ]),
    );
  const daysOf = (...args: Parameters<typeof withGapsOf>) =>
    new Map(
      [...withGapsOf(...args)].map(([domain, found]) => [domain, found.days]),
    );
  const currentWithGaps = withGapsOf(filters, rankedCurrent, measurements);
  const current = new Map(
    [...currentWithGaps].map(([domain, found]) => [domain, found.days]),
  );
  const previous = daysOf(
    comparisonRange,
    rankedComparison,
    comparisonMeasurements,
  );

  const datesOf = (days: ReturnType<typeof daysOf>) =>
    [...(days.get(ownDomain) ?? [])].map(([date, day]) => ({ date, day }));
  const { day: asOf, before: asOfBefore } = completeDayPair(
    datesOf(current),
    datesOf(previous),
    (entry) => entry.day !== null,
  );

  const ranking: CompetitorBoardRankingRow[] = participants
    .map((participant) => {
      const now =
        current.get(participant.domain)!.get(asOf?.date ?? "") ?? null;
      const before =
        previous.get(participant.domain)!.get(asOfBefore?.date ?? "") ?? null;
      return {
        id: participant.id,
        domain: participant.domain,
        label: participant.label,
        own: participant.own,
        rank: null,
        visibility: now?.visibility ?? null,
        visibilityDelta:
          now && before
            ? visibilityChange(
                now.visibility,
                before.visibility,
                before.rankedCount > 0,
              )
            : null,
        avgPosition: now?.avgPosition ?? null,
        coveragePct: now?.coveragePct ?? null,
        overlapCount: participant.own ? null : (now?.rankedCount ?? null),
        rankedCount: now?.rankedCount ?? null,
        keywordCount: now?.keywordCount ?? null,
        compareSites: summarizeCompareSites(windowRows, participant.domain),
      };
    })
    .sort((left, right) => (right.visibility ?? -1) - (left.visibility ?? -1))
    .map((row, index) => ({
      ...row,
      rank: row.visibility === null ? null : index + 1,
    }));

  /* One point per measured day, or per ISO week in a long window: then the
     week's newest complete day, else its newest day as a gap. */
  const buckets = new Map<string, { date: string; day: unknown }[]>();
  const weekly = shouldDownsampleToWeeks(filters.startDate, filters.endDate);
  for (const entry of datesOf(current)) {
    const key = weekly ? weekStartIso(entry.date) : entry.date;
    buckets.set(key, [...(buckets.get(key) ?? []), entry]);
  }
  const pointDates = [...buckets.values()].map(
    (entries) =>
      (lastCompleteDay(entries, (entry) => entry.day !== null) ??
        entries.at(-1)!)!.date,
  );
  const seriesOf = (domain: string): CompetitorBoardSeriesPoint[] =>
    pointDates.map((date) => {
      const day = current.get(ownDomain)!.get(date)
        ? (current.get(domain)!.get(date) ?? null)
        : null;
      return {
        date,
        visibility: day?.visibility ?? null,
        avgPosition: day?.avgPosition ?? null,
        coverage: day?.coveragePct ?? null,
      };
    });

  /* The reasons of the points seriesOf leaves blank, from the same days. */
  const gapsOf = (domain: string): SerpGapDay[] => {
    const ownGaps = currentWithGaps.get(ownDomain)!.gaps;
    const gaps = currentWithGaps.get(domain)!.gaps;
    return pointDates.flatMap((date) => {
      const own = ownGaps.get(date) ?? [];
      const reasons =
        domain === ownDomain
          ? own
          : competitorGapReasons(own, gaps.get(date) ?? []);
      return reasons.length > 0 ? [{ date, reasons }] : [];
    });
  };

  let matrix: CompetitorBoardMatrix;
  if (includeMatrix && latest && latestDepth) {
    const domains = domainList;
    const scored = keywords.map((keyword) => {
      const perDomain = latest.get(keyword.serpKeywordId);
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
          : competitorGapScore(
              cells[0] ?? null,
              cells.slice(1),
              keyword.volume,
            ),
        cells,
        unknown,
        checkedDepth: latestDepth.get(keyword.serpKeywordId) ?? null,
      };
    });
    scored.sort((left, right) => right.gapScore - left.gapScore);
    matrix = {
      domains,
      keywords: scored.map(({ cuid, keyword, volume, gapScore }) => ({
        cuid,
        keyword,
        volume,
        gapScore,
      })),
      cells: scored.map((entry) => entry.cells),
      unknown: scored.map((entry) => entry.unknown),
      checkedDepth: scored.map((entry) => entry.checkedDepth),
    };
  } else {
    matrix = emptyMatrix();
  }

  return {
    ownDomain,
    meta: {
      competitorCount: competitors.length,
      keywordCount: keywords.length,
      lastMeasuredAt,
      asOf: asOf?.date ?? null,
      measurementDepth,
    },
    series: participants.map((participant) => ({
      domain: participant.domain,
      own: participant.own,
      points: seriesOf(participant.domain),
      gaps: gapsOf(participant.domain),
    })),
    ranking,
    matrix,
    ownOnDay: keywords.flatMap((keyword) => {
      const position = asOf?.day?.ranks.get(keyword.serpKeywordId);
      return position === undefined
        ? []
        : [{ volume: keyword.volume, position }];
    }),
  };
}

export type VisibilityShare = {
  domain: string;
  own: boolean;
  /** Null when the position is unknown on the day. */
  visibility: number | null;
  /** The domain stood on one of the day's pages. */
  ranked: boolean;
};

export type OwnDomainVisibilityDays = {
  days: Map<string, DomainDay | null>;
  gaps: Map<string, SerpGapReason[]>;
  hasAnyMeasurement: boolean;
};

async function loadOwnDomainDays(
  projectId: number,
  rootUrl: string,
  startDate: string,
  endDate: string,
  active: readonly {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
  }[],
) {
  const { serpKeywordIds, keywordRows, keywords } =
    await loadKeywordMeta(active);

  const ownDomain = rootUrl ? normalizeDomain(rootUrl) : "";
  const positionDomain = ownPositionDomain(projectDomain(rootUrl));
  const lookbackStart = subtractDaysIso(startDate, SERP_CARRY_LOOKBACK_DAYS);
  const [days, frequencyChanges, { coverage, measurements }] =
    await Promise.all([
      serpOwnPositionRepo
        .listRange(
          serpKeywordIds,
          positionDomain,
          lookbackStart,
          endDate,
          projectId,
        )
        .then((found) =>
          completeOwnPositions(found, positionDomain, projectId),
        ),
      serpKeywordFrequencyChangeRepo.listSince(serpKeywordIds, startDate),
      loadCoverage(projectId, serpKeywordIds, lookbackStart, endDate),
    ]);

  const sourceKey = (row: { serpKeywordId: number; date: string }) =>
    `${row.serpKeywordId}|${row.date}`;
  /* The best hit is a subdomain's: the domain itself may stand further down. */
  const onSubdomain = (row: (typeof days)[number]) =>
    row.own.url !== null && normalizeDomain(row.own.url) !== ownDomain;
  const subdomainDays = days.filter(onSubdomain);
  const exactRanks =
    subdomainDays.length > 0
      ? new Map(
          (
            await serpRankingRepo.listItemsByUnitDates(
              subdomainDays.map(({ serpKeywordId, date }) => ({
                serpKeywordId,
                date,
              })),
              projectId,
            )
          ).map((row) => [
            sourceKey(row),
            rankFor(toItems(row.items), ownDomain),
          ]),
        )
      : new Map<string, number | null>();
  const ownRows = days.map((row) => {
    const rank = onSubdomain(row)
      ? (exactRanks.get(sourceKey(row)) ?? null)
      : row.own.rank;
    const { complete, checkedDepth } = coverage(row);
    return {
      serpKeywordId: row.serpKeywordId,
      date: row.date,
      ranks: new Map(rank !== null || complete ? [[ownDomain, rank]] : []),
      checkedDepth,
    };
  });
  const figures = {
    measurements,
    frequencyChanges,
    keywords,
  };
  const { days: own, gaps: ownGaps } = buildDomainDaysWithGaps({
    ...figures,
    rows: ownRows,
    units: keywordRows,
    startDate,
    endDate,
    domain: ownDomain,
  });

  return {
    ownDomain,
    keywordRows,
    days,
    frequencyChanges,
    coverage,
    measurements,
    figures,
    own,
    ownGaps,
  };
}

/**
 * Own-domain-only exact-domain visibility per measured day across
 * `[startDate, endDate]`. Backed by `serp_own_positions`, falling back to
 * `serp_rankings.items` only on subdomain-hit days — no competitor queries and
 * no top-100 JSONB scans on normal projects.
 */
export async function getOwnDomainVisibilityDays(
  projectId: number,
  rootUrl: string,
  range: { startDate: string; endDate: string },
): Promise<OwnDomainVisibilityDays> {
  const tracked = await trackedKeywordRepo.listByProject(projectId);
  const active = tracked.filter((entry) => entry.active);
  if (active.length === 0) {
    return {
      days: new Map(),
      gaps: new Map(),
      hasAnyMeasurement: false,
    };
  }
  const { own, ownGaps } = await loadOwnDomainDays(
    projectId,
    rootUrl,
    range.startDate,
    range.endDate,
    active,
  );
  return {
    days: own,
    gaps: ownGaps,
    hasAnyMeasurement: own.size > 0,
  };
}

/**
 * The board's visibility figures without its comparison window and without a
 * top 100 per keyword and day:
 *
 * - `ownByDay`: the own domain's series, one value per measured day, null on a
 *   day with an unknown position; `ownGaps` says why.
 * - `sharesOn(day)`: the `visibility` column of the board's ranking on that
 *   day, most visible first; empty without a day.
 *
 * The own domain is read from the stored own positions. Those also count
 * subdomains, the board does not: only such a day needs its items.
 */
export async function getVisibilityFigures(
  projectId: number,
  rootUrl: string,
  startDate: string,
  endDate: string,
): Promise<{
  ownByDay: Map<string, number | null>;
  /** Why each null day of `ownByDay` is null (RANKH-160). */
  ownGaps: Map<string, SerpGapReason[]>;
  sharesOn: (day: string | null) => Promise<VisibilityShare[]>;
}> {
  const nothing = {
    ownByDay: new Map<string, number | null>(),
    ownGaps: new Map<string, SerpGapReason[]>(),
    sharesOn: async () => [],
  };
  const [tracked, competitors] = await Promise.all([
    trackedKeywordRepo.listByProject(projectId),
    trackedCompetitorRepo.listByProject(projectId),
  ]);
  const active = tracked.filter((entry) => entry.active);
  if (active.length === 0) return nothing;
  const {
    ownDomain,
    keywordRows,
    days,
    frequencyChanges,
    coverage,
    measurements,
    figures,
    own,
    ownGaps,
  } = await loadOwnDomainDays(projectId, rootUrl, startDate, endDate, active);
  if (own.size === 0) return nothing;
  const ownByDay = new Map(
    [...own].map(([date, day]) => [date, day?.visibility ?? null]),
  );

  const sharesOn = async (day: string | null): Promise<VisibilityShare[]> => {
    if (!day) return [];
    /* The result each keyword counts with on the day; its items say where the
       competitors stood. */
    const carried = carryForwardRankings({
      rows: days.map(
        ({ serpKeywordId, date, resultCount, seResultsCount }) => ({
          serpKeywordId,
          date,
          measuredOn: date,
          resultCount,
          seResultsCount,
        }),
      ),
      measurements,
      units: keywordRows,
      frequencyChanges,
      startDate: day,
      endDate: day,
    });
    /* No row where the newest measurement failed: unknown for every domain. */
    const sources = carried.rows;
    const items = new Map(
      (
        await serpRankingRepo.listItemsByUnitDates(
          sources.map((row) => ({
            serpKeywordId: row.serpKeywordId,
            date: row.measuredOn,
          })),
          projectId,
        )
      ).map((row) => [row.serpKeywordId, toItems(row.items)]),
    );
    const competitorDomains = competitors.map((row) =>
      normalizeDomain(row.domain),
    );
    const domainCache =
      competitorDomains.length > 0 ? new Map<string, string>() : undefined;
    const rows = sources.map((row) => {
      const list = items.get(row.serpKeywordId) ?? [];
      const { complete } = coverage({ ...row, date: row.measuredOn });
      const byDomain =
        competitorDomains.length > 0
          ? firstRankByDomain(list, domainCache)
          : null;
      const ranks = new Map<string, number | null>();
      for (const domain of competitorDomains) {
        const rank = byDomain?.get(domain) ?? null;
        if (rank !== null || complete) ranks.set(domain, rank);
      }
      return { serpKeywordId: row.serpKeywordId, date: day, ranks };
    });
    const share = (
      domain: string,
      isOwn: boolean,
      found: ReturnType<typeof own.get>,
    ): VisibilityShare => ({
      domain,
      own: isOwn,
      visibility: found?.visibility ?? null,
      ranked: (found?.rankedCount ?? 0) > 0,
    });
    return [
      share(ownDomain, true, own.get(day)),
      ...competitorDomains.map((domain) =>
        share(
          domain,
          false,
          buildDomainDays({
            ...figures,
            measurements: carried.measurements,
            rows,
            units: [],
            startDate: day,
            endDate: day,
            domain,
          }).get(day),
        ),
      ),
    ].sort((left, right) => (right.visibility ?? -1) - (left.visibility ?? -1));
  };

  return {
    ownByDay,
    ownGaps,
    sharesOn,
  };
}
