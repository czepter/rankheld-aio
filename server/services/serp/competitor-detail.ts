import * as serpKeywordFrequencyChangeRepo from "#server/repositories/serp-keyword-frequency-change.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { addDaysIso, subtractDaysIso } from "#server/utils/date-window";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import {
  classifyCompetitorCell,
  competitorGapScore,
  detectLeadChange,
  shouldDownsampleToWeeks,
  UNRANKED_POSITION,
  weekStartIso,
} from "~~/shared/utils/competitor-board";
import { completeDayPair, lastCompleteDay } from "~~/shared/utils/complete-day";
import { avgPosition } from "~~/shared/utils/serp-position";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import {
  type CompareSitesKeywordPresence,
  type CompareSitesPresence,
  compareSitesByKeyword,
  summarizeCompareSites,
} from "./competitor-block-presence";
import { SERP_CARRY_LOOKBACK_DAYS } from "./carry-forward";
import { firstRankByDomain } from "./competitor-board";
import { normalizeDomain } from "./competitors";
import type { DateItemsWithKeywordRow } from "#server/repositories/serp-ranking.repo";
import {
  loadComparisonCoverage,
  type CoverageMeasurement,
  type CoverageOf,
} from "./coverage";
import {
  buildDomainDays,
  buildDomainDaysWithGaps,
  type DayRanks,
  type DomainDay,
} from "./domain-days";
import { competitorGapReasons } from "./gap-reasons";
import { toItems } from "./ranking-shapes";

/**
 * Two-participant sibling of the board's window scan. Reuses the same
 * repositories and the same reduction shape, but keeps url/title (the board
 * throws them away) because "which page" is the whole point of this page.
 */

export type CompetitorDetailFilters = {
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
};

type Side = {
  position: number | null;
  url: string | null;
  title: string | null;
};

type SeriesSide = {
  /**
   * All three are null, a gap, on a day with an unknown position of this side
   * or of the own one.
   */
  visibility: number | null;
  avgPosition: number | null;
  coverage: number | null;
};

export type CompetitorDetailSeriesPoint = {
  date: string;
  own: SeriesSide;
  rival: SeriesSide;
};

export type CompetitorDetail = {
  ownDomain: string;
  competitor: {
    id: string;
    domain: string;
    label: string | null;
    /** Null without a visibility to rank by. */
    rank: number | null;
    participantCount: number;
  };
  meta: {
    overlapCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  /** The day `duel` speaks for: the newest on which every own position is known. */
  asOf: string | null;
  /** Null figures are unknown on `asOf`, or there is no such day. */
  duel: {
    visibility: {
      own: number | null;
      rival: number | null;
      ownDeltaVsComparison: number | null;
      rivalDeltaVsComparison: number | null;
    };
    avgPosition: { own: number | null; rival: number | null };
    coverage: {
      own: number | null;
      rival: number | null;
      rivalOnlyKeywordCount: number | null;
    };
    topTen: { own: number | null; rival: number | null };
    headToHead: {
      ownWins: number;
      rivalWins: number;
      ties: number;
    } | null;
  };
  series: CompetitorDetailSeriesPoint[];
  /**
   * Why a side of a `series` point has no figures (RANKH-160): the rival
   * names the own reasons on a day blank for the own side, then its own.
   */
  seriesGaps?: {
    date: string;
    own: SerpGapReason[];
    rival: SerpGapReason[];
  }[];
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    own: Side;
    rival: Side;
    gap: number | null;
    gapScore: number;
    /** The list ended early without the page: the position is unknown. */
    ownUnknown: boolean;
    rivalUnknown: boolean;
  }[];
  rivalPages: {
    url: string;
    title: string | null;
    keywordCount: number;
    avgPosition: number | null;
  }[];
  movements: {
    cuid: string;
    keyword: string;
    direction: "gained" | "lost";
    ownFrom: number | null;
    ownTo: number | null;
    rivalFrom: number | null;
    rivalTo: number | null;
  }[];
  /** The rival's presence in the similar-sites block, apart from all of the above. */
  compareSites: CompareSitesPresence & {
    keywords: CompareSitesKeywordPresence[];
  };
};

type KeywordMeta = {
  cuid: string;
  keyword: string;
  serpKeywordId: number;
  volume: number | null;
};

function rankFor(items: ReturnType<typeof toItems>, domain: string): Side {
  const match = items.find((entry) => normalizeDomain(entry.domain) === domain);
  return {
    position: match?.rank ?? null,
    url: match?.url ?? null,
    title: match?.title ?? null,
  };
}

/** The positions of the given domains in each stored list. */
function rankRows(
  rows: readonly DateItemsWithKeywordRow[],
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
      ...row,
      resultCount: items.length,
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

type Days = Map<string, DomainDay | null>;

const datesOf = (days: Days) => [...days].map(([date, day]) => ({ date, day }));

const isKnown = (entry: { day: DomainDay | null }) => entry.day !== null;

/**
 * One point per measured day (or per ISO week once the window exceeds 90 days:
 * the week's newest complete day, else its newest day as a gap), as the board
 * draws them. A day incomplete for the own side gaps the rival too: the duel
 * does not speak for it either (RANKH-144).
 */
function buildSeries(
  own: Days,
  rival: Days,
  bucketToWeeks: boolean,
): CompetitorDetailSeriesPoint[] {
  const buckets = new Map<string, ReturnType<typeof datesOf>>();
  for (const entry of datesOf(own)) {
    const key = bucketToWeeks ? weekStartIso(entry.date) : entry.date;
    buckets.set(key, [...(buckets.get(key) ?? []), entry]);
  }
  const side = (day: DomainDay | null | undefined): SeriesSide => ({
    visibility: day?.visibility ?? null,
    avgPosition: day?.avgPosition ?? null,
    coverage: day?.coveragePct ?? null,
  });
  return [...buckets.values()].map((entries) => {
    const { date } = lastCompleteDay(entries, isKnown) ?? entries.at(-1)!;
    const ownDay = own.get(date);
    return {
      date,
      own: side(ownDay),
      rival: side(ownDay ? rival.get(date) : null),
    };
  });
}

export async function buildCompetitorDetail(
  projectId: number,
  rootUrl: string,
  competitorCuid: string,
  filters: CompetitorDetailFilters,
): Promise<CompetitorDetail | null> {
  const [competitors, tracked] = await Promise.all([
    trackedCompetitorRepo.listByProject(projectId),
    trackedKeywordRepo.listByProject(projectId),
  ]);

  const competitorRow = competitors.find((row) => row.cuid === competitorCuid);
  if (!competitorRow) return null;

  const ownDomain = rootUrl ? normalizeDomain(rootUrl) : "";
  const rivalDomain = normalizeDomain(competitorRow.domain);

  const active = tracked.filter((entry) => entry.active);
  const serpKeywordIds = [
    ...new Set(active.map((entry) => entry.serpKeywordId)),
  ];
  const keywordRows =
    serpKeywordIds.length > 0
      ? await serpKeywordRepo.findByIds(serpKeywordIds)
      : [];
  const volumeRows =
    keywordRows.length > 0
      ? await serpKeywordRepo.findVolumesByNormalizedKeywords([
          ...new Set(keywordRows.map((row) => row.normalizedKeyword)),
        ])
      : [];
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

  const emptyMeta = { overlapCount: 0, keywordCount: 0, lastMeasuredAt: null };
  const emptyDuel = {
    visibility: {
      own: null,
      rival: null,
      ownDeltaVsComparison: null,
      rivalDeltaVsComparison: null,
    },
    avgPosition: { own: null, rival: null },
    coverage: { own: null, rival: null, rivalOnlyKeywordCount: null },
    topTen: { own: null, rival: null },
    headToHead: null,
  };

  if (serpKeywordIds.length === 0) {
    return {
      ownDomain,
      competitor: {
        id: competitorRow.cuid,
        domain: rivalDomain,
        label: competitorRow.label,
        rank: null,
        participantCount: competitors.length + 1,
      },
      meta: emptyMeta,
      asOf: null,
      duel: emptyDuel,
      series: [],
      seriesGaps: [],
      keywords: [],
      rivalPages: [],
      movements: [],
      compareSites: { compareSitesDays: 0, measuredDays: 0, keywords: [] },
    };
  }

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
    carryRows,
    comparisonCarryRows,
    frequencyChanges,
    {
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
  const comparisonRows = comparisonCarryRows.filter(
    (row) =>
      row.date >= comparisonRange.startDate &&
      row.date <= comparisonRange.endDate,
  );
  const rows = carryRows.filter(
    (row) => row.date >= filters.startDate && row.date <= filters.endDate,
  );

  const allParticipantDomains = [
    ownDomain,
    ...competitors.map((row) => normalizeDomain(row.domain)),
  ];
  const daysOf = (
    window: { startDate: string; endDate: string },
    ranked: DayRanks[],
    measured: readonly CoverageMeasurement[],
    domain: string,
  ) =>
    buildDomainDays({
      ...window,
      rows: ranked,
      measurements: measured,
      units: keywordRows,
      frequencyChanges,
      keywords,
      domain,
    });
  const domainCache = new Map<string, string>();
  const rankedBefore = rankRows(
    comparisonCarryRows,
    allParticipantDomains,
    comparisonCoverage,
    domainCache,
  );
  const ranked = canReuseComparisonLookback
    ? [
        ...rankedBefore.filter((row) => row.date >= lookbackStart),
        ...rankRows(carryRows, allParticipantDomains, coverage, domainCache),
      ]
    : rankRows(carryRows, allParticipantDomains, coverage, domainCache);
  const withGapsOf = (domain: string) =>
    buildDomainDaysWithGaps({
      ...filters,
      rows: ranked,
      measurements,
      units: keywordRows,
      frequencyChanges,
      keywords,
      domain,
    });
  const { days: ownDays, gaps: ownGaps } = withGapsOf(ownDomain);
  const { days: rivalDays, gaps: rivalGaps } = withGapsOf(rivalDomain);
  const ownDaysBefore = daysOf(
    comparisonRange,
    rankedBefore,
    comparisonMeasurements,
    ownDomain,
  );
  const rivalDaysBefore = daysOf(
    comparisonRange,
    rankedBefore,
    comparisonMeasurements,
    rivalDomain,
  );
  const { day: asOf, before: asOfBefore } = completeDayPair(
    datesOf(ownDays),
    datesOf(ownDaysBefore),
    isKnown,
  );

  const rankValue = (domain: string) =>
    daysOf(filters, ranked, measurements, domain).get(asOf?.date ?? "")
      ?.visibility ?? null;
  const field = allParticipantDomains
    .map((domain) => ({ domain, visibility: rankValue(domain) }))
    .sort((a, b) => (b.visibility ?? -1) - (a.visibility ?? -1));
  const fieldIndex = field.findIndex((entry) => entry.domain === rivalDomain);
  const rank = field[fieldIndex]?.visibility == null ? null : fieldIndex + 1;

  // Latest-per-keyword state inside each window, keyed by serpKeywordId.
  function latestByKeyword(
    dateRows: readonly {
      serpKeywordId: number;
      date: string;
      items: unknown;
      seResultsCount: number | null;
    }[],
    coverageOfRow: CoverageOf,
  ) {
    const seenDate = new Map<number, string>();
    const latest = new Map<number, { own: Side; rival: Side }>();
    /* Missing from a list that ended early: unknown, not behind or lost. */
    const unknownOwn = new Set<number>();
    const unknownRival = new Set<number>();
    let lastMeasuredAt: string | null = null;
    for (const row of dateRows) {
      if (!lastMeasuredAt || row.date > lastMeasuredAt)
        lastMeasuredAt = row.date;
      const seen = seenDate.get(row.serpKeywordId);
      if (seen && row.date < seen) continue;
      seenDate.set(row.serpKeywordId, row.date);
      const items = toItems(row.items);
      const own = rankFor(items, ownDomain);
      const rival = rankFor(items, rivalDomain);
      latest.set(row.serpKeywordId, { own, rival });
      const { complete } = coverageOfRow({
        ...row,
        resultCount: items.length,
      });
      for (const [side, unknown] of [
        [own, unknownOwn],
        [rival, unknownRival],
      ] as const) {
        if (side.position === null && !complete) unknown.add(row.serpKeywordId);
        else unknown.delete(row.serpKeywordId);
      }
    }
    return { latest, lastMeasuredAt, unknownOwn, unknownRival };
  }

  const current = latestByKeyword(rows, coverage);
  const previous = latestByKeyword(comparisonRows, comparisonCoverage);
  const unsure = (window: typeof current, id: number) =>
    window.unknownOwn.has(id) || window.unknownRival.has(id);

  const ownNow = asOf?.day ?? null;
  const rivalNow = rivalDays.get(asOf?.date ?? "") ?? null;
  const ownBefore = asOfBefore?.day ?? null;
  const rivalBefore = rivalDaysBefore.get(asOfBefore?.date ?? "") ?? null;
  const change = (now: DomainDay | null, before: DomainDay | null) =>
    now && before
      ? Math.round((now.visibility - before.visibility) * 10) / 10
      : null;
  const topTen = (day: DomainDay | null) =>
    day
      ? [...day.ranks.values()].filter((r) => r !== null && r <= 10).length
      : null;

  /* Verdicts of the day; without both sides there are none. */
  let headToHead: CompetitorDetail["duel"]["headToHead"] = null;
  let rivalOnlyKeywordCount: number | null = null;
  if (ownNow && rivalNow) {
    headToHead = { ownWins: 0, rivalWins: 0, ties: 0 };
    rivalOnlyKeywordCount = 0;
    for (const [id, own] of ownNow.ranks) {
      const rival = rivalNow.ranks.get(id) ?? null;
      const state = classifyCompetitorCell(own, rival);
      if (state === "ahead") headToHead.ownWins += 1;
      else if (state === "behind") headToHead.rivalWins += 1;
      else if (state === "tie") headToHead.ties += 1;
      if (own === null && rival !== null) rivalOnlyKeywordCount += 1;
    }
  }

  const anyRivalPresence = keywords.filter(
    (k) =>
      (current.latest.get(k.serpKeywordId)?.rival.position ?? null) !== null,
  ).length;

  const keywordRowsOut: CompetitorDetail["keywords"] = [];
  const movements: CompetitorDetail["movements"] = [];

  for (const k of keywords) {
    const now = current.latest.get(k.serpKeywordId) ?? {
      own: { position: null, url: null, title: null },
      rival: { position: null, url: null, title: null },
    };
    const before = previous.latest.get(k.serpKeywordId) ?? {
      own: { position: null, url: null, title: null },
      rival: { position: null, url: null, title: null },
    };

    const state = classifyCompetitorCell(now.own.position, now.rival.position);
    const unknownNow = unsure(current, k.serpKeywordId);
    const gap =
      unknownNow || (now.own.position === null && now.rival.position === null)
        ? null
        : (now.rival.position ?? UNRANKED_POSITION) -
          (now.own.position ?? UNRANKED_POSITION);

    keywordRowsOut.push({
      cuid: k.cuid,
      keyword: k.keyword,
      volume: k.volume,
      own: now.own,
      rival: now.rival,
      gap,
      gapScore: current.unknownOwn.has(k.serpKeywordId)
        ? 0
        : competitorGapScore(now.own.position, [now.rival.position], k.volume),
      ownUnknown: current.unknownOwn.has(k.serpKeywordId),
      rivalUnknown: current.unknownRival.has(k.serpKeywordId),
    });

    const beforeState = classifyCompetitorCell(
      before.own.position,
      before.rival.position,
    );
    const direction = detectLeadChange(beforeState, state);
    if (direction && !unknownNow && !unsure(previous, k.serpKeywordId)) {
      movements.push({
        cuid: k.cuid,
        keyword: k.keyword,
        direction,
        ownFrom: before.own.position,
        ownTo: now.own.position,
        rivalFrom: before.rival.position,
        rivalTo: now.rival.position,
      });
    }
  }

  keywordRowsOut.sort((left, right) => right.gapScore - left.gapScore);

  const rivalPageMap = new Map<
    string,
    {
      url: string;
      title: string | null;
      keywordCount: number;
      positions: number[];
    }
  >();
  for (const k of keywords) {
    const rival = current.latest.get(k.serpKeywordId)?.rival;
    if (!rival?.url || rival.position === null) continue;
    const existing = rivalPageMap.get(rival.url) ?? {
      url: rival.url,
      title: rival.title,
      keywordCount: 0,
      positions: [],
    };
    existing.keywordCount += 1;
    existing.positions.push(rival.position);
    rivalPageMap.set(rival.url, existing);
  }
  const rivalPages = [...rivalPageMap.values()]
    .map(({ url, title, keywordCount, positions }) => ({
      url,
      title,
      keywordCount,
      avgPosition: avgPosition(positions).value,
    }))
    .sort((left, right) => right.keywordCount - left.keywordCount);

  const series = buildSeries(
    ownDays,
    rivalDays,
    shouldDownsampleToWeeks(filters.startDate, filters.endDate),
  );

  return {
    ownDomain,
    competitor: {
      id: competitorRow.cuid,
      domain: rivalDomain,
      label: competitorRow.label,
      rank,
      participantCount: competitors.length + 1,
    },
    meta: {
      overlapCount: anyRivalPresence,
      keywordCount: keywords.length,
      lastMeasuredAt: current.lastMeasuredAt,
    },
    asOf: asOf?.date ?? null,
    duel: {
      visibility: {
        own: ownNow?.visibility ?? null,
        rival: rivalNow?.visibility ?? null,
        ownDeltaVsComparison: change(ownNow, ownBefore),
        rivalDeltaVsComparison: change(rivalNow, rivalBefore),
      },
      avgPosition: {
        own: ownNow?.avgPosition ?? null,
        rival: rivalNow?.avgPosition ?? null,
      },
      coverage: {
        own: ownNow?.coveragePct ?? null,
        rival: rivalNow?.coveragePct ?? null,
        rivalOnlyKeywordCount,
      },
      topTen: { own: topTen(ownNow), rival: topTen(rivalNow) },
      headToHead,
    },
    series,
    seriesGaps: series.flatMap(({ date }) => {
      const own = ownGaps.get(date) ?? [];
      const rival = competitorGapReasons(own, rivalGaps.get(date) ?? []);
      return own.length > 0 || rival.length > 0 ? [{ date, own, rival }] : [];
    }),
    keywords: keywordRowsOut,
    rivalPages,
    movements,
    compareSites: {
      ...summarizeCompareSites(rows, rivalDomain),
      keywords: compareSitesByKeyword(rows, keywords, rivalDomain),
    },
  };
}
