import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import {
  classifyCompetitorCell,
  competitorGapScore,
  detectLeadChange,
  shouldDownsampleToWeeks,
  UNRANKED_POSITION,
  weekStartIso,
} from "~~/shared/utils/competitor-board";
import { avgPosition } from "~~/shared/utils/serp-position";
import {
  type CompareSitesKeywordPresence,
  type CompareSitesPresence,
  compareSitesByKeyword,
  summarizeCompareSites,
} from "./competitor-block-presence";
import { normalizeDomain } from "./competitors";
import type { DateItemsWithKeywordRow } from "#server/repositories/serp-ranking.repo";
import { loadCoverage, type CoverageOf } from "./coverage";
import { toItems, visibilityScore } from "./ranking-shapes";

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

export type CompetitorDetailSeriesPoint = {
  date: string;
  own: { visibility: number; avgPosition: number | null; coverage: number };
  rival: { visibility: number; avgPosition: number | null; coverage: number };
};

export type CompetitorDetail = {
  ownDomain: string;
  competitor: {
    id: string;
    domain: string;
    label: string | null;
    rank: number;
    participantCount: number;
  };
  meta: {
    overlapCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  duel: {
    visibility: {
      own: number;
      rival: number;
      ownDeltaVsComparison: number | null;
      rivalDeltaVsComparison: number | null;
    };
    avgPosition: { own: number | null; rival: number | null };
    coverage: { own: number; rival: number; rivalOnlyKeywordCount: number };
    headToHead: { ownWins: number; rivalWins: number; ties: number };
  };
  series: CompetitorDetailSeriesPoint[];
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

/**
 * Visibility for every tracked participant (own domain + every competitor),
 * not just the two-participant duel — needed once, here, to compute
 * competitor.rank against the whole field, matching how the board ranks the
 * same domain. Reuses the rows already fetched for the duel; no extra query.
 */
function fieldVisibilityRanking(
  rows: readonly DateItemsWithKeywordRow[],
  keywords: readonly KeywordMeta[],
  volumeBySerpKeywordId: ReadonlyMap<number, number | null>,
  participantDomains: readonly string[],
  coverage: CoverageOf,
): { domain: string; visibility: number }[] {
  const latestByKeywordAndDomain = new Map<
    number,
    Map<string, number | null>
  >();
  const seenDate = new Map<number, string>();
  for (const row of rows) {
    const seen = seenDate.get(row.serpKeywordId);
    if (seen && row.date < seen) continue;
    seenDate.set(row.serpKeywordId, row.date);
    const items = toItems(row.items);
    // No entry: missing from a list that ended early, so unknown (RANKH-115).
    const { complete } = coverage({ ...row, resultCount: items.length });
    const perDomain = new Map<string, number | null>();
    for (const domain of participantDomains) {
      const rank = rankFor(items, domain).position;
      if (rank !== null || complete) perDomain.set(domain, rank);
    }
    latestByKeywordAndDomain.set(row.serpKeywordId, perDomain);
  }

  return participantDomains
    .map((domain) => {
      const entries = keywords
        .filter((keyword) => {
          const perDomain = latestByKeywordAndDomain.get(keyword.serpKeywordId);
          return !perDomain || perDomain.has(domain);
        })
        .map((keyword) => ({
          rank:
            latestByKeywordAndDomain.get(keyword.serpKeywordId)?.get(domain) ??
            null,
          volume: volumeBySerpKeywordId.get(keyword.serpKeywordId) ?? null,
        }));
      return { domain, visibility: visibilityScore(entries).score };
    })
    .sort((a, b) => b.visibility - a.visibility);
}

function summarize(
  entries: readonly { rank: number | null; volume: number | null }[],
) {
  const ranked = entries.filter((entry) => entry.rank !== null);
  return {
    visibility: visibilityScore(entries).score,
    avgPosition: avgPosition(entries.map((entry) => entry.rank)).value,
    coveragePct:
      entries.length > 0
        ? Math.round((ranked.length / entries.length) * 1000) / 10
        : 0,
  };
}

/**
 * Full day-by-day (or ISO-week, once the window exceeds 90 days) walk of the
 * window's ranking rows, restricted to the two duel participants. Mirrors
 * `reduceWindow`'s series construction in competitor-board.ts: bucket rows by
 * calendar day (or by `weekStartIso` once downsampled), but always emit the
 * REAL latest date seen inside that bucket rather than the bucket key itself,
 * so a single-day window (or the final partial week of a long one) reports
 * its actual date instead of an artificial Monday.
 */
function buildSeries(
  rows: readonly DateItemsWithKeywordRow[],
  keywords: readonly KeywordMeta[],
  ownDomain: string,
  rivalDomain: string,
  bucketToWeeks: boolean,
  coverage: CoverageOf,
): CompetitorDetailSeriesPoint[] {
  const volumeByKeywordId = new Map(
    keywords.map((k) => [k.serpKeywordId, k.volume]),
  );

  // bucket key (day, or Monday-of-week when downsampled) -> keywordId -> domain -> rank
  const byBucket = new Map<string, Map<number, Map<string, number | null>>>();
  const bucketRepresentativeDate = new Map<string, string>();

  for (const row of rows) {
    const items = toItems(row.items);
    const { complete } = coverage({ ...row, resultCount: items.length });
    const perDomain = new Map<string, number | null>();
    for (const domain of [ownDomain, rivalDomain]) {
      const rank = rankFor(items, domain).position;
      if (rank !== null || complete) perDomain.set(domain, rank);
    }

    const bucketKey = bucketToWeeks ? weekStartIso(row.date) : row.date;
    const bucket = byBucket.get(bucketKey) ?? new Map();
    bucket.set(row.serpKeywordId, perDomain);
    byBucket.set(bucketKey, bucket);
    const representative = bucketRepresentativeDate.get(bucketKey);
    if (!representative || row.date > representative) {
      bucketRepresentativeDate.set(bucketKey, row.date);
    }
  }

  const summarizeBucket = (
    positions: Map<number, Map<string, number | null>>,
    domain: string,
  ) => {
    const entries = keywords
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
      coverage:
        entries.length > 0
          ? Math.round((ranked.length / entries.length) * 1000) / 10
          : 0,
    };
  };

  return [...byBucket.keys()].sort().map((bucketKey) => {
    const positions = byBucket.get(bucketKey) as Map<
      number,
      Map<string, number | null>
    >;
    const date = bucketRepresentativeDate.get(bucketKey) ?? bucketKey;
    return {
      date,
      own: summarizeBucket(positions, ownDomain),
      rival: summarizeBucket(positions, rivalDomain),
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

  const volumeBySerpKeywordId = new Map(
    keywords.map((k) => [k.serpKeywordId, k.volume]),
  );

  const emptyMeta = { overlapCount: 0, keywordCount: 0, lastMeasuredAt: null };
  const emptyDuel = {
    visibility: {
      own: 0,
      rival: 0,
      ownDeltaVsComparison: null,
      rivalDeltaVsComparison: null,
    },
    avgPosition: { own: null, rival: null },
    coverage: { own: 0, rival: 0, rivalOnlyKeywordCount: 0 },
    headToHead: { ownWins: 0, rivalWins: 0, ties: 0 },
  };

  if (serpKeywordIds.length === 0) {
    // No active tracked keywords means no measurement data at all, so every
    // participant is tied at 0 visibility — fieldVisibilityRanking has no
    // rows to rank against here, so creation order is the only meaningful
    // tie-break available in this branch.
    const rank =
      [
        ownDomain,
        ...competitors.map((row) => normalizeDomain(row.domain)),
      ].indexOf(rivalDomain) + 1;
    return {
      ownDomain,
      competitor: {
        id: competitorRow.cuid,
        domain: rivalDomain,
        label: competitorRow.label,
        rank,
        participantCount: competitors.length + 1,
      },
      meta: emptyMeta,
      duel: emptyDuel,
      series: [],
      keywords: [],
      rivalPages: [],
      movements: [],
      compareSites: { compareSitesDays: 0, measuredDays: 0, keywords: [] },
    };
  }

  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);
  const [rows, comparisonRows, { coverage }, { coverage: comparisonCoverage }] =
    await Promise.all([
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange(
        serpKeywordIds,
        filters.startDate,
        filters.endDate,
        projectId,
      ),
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange(
        serpKeywordIds,
        comparisonRange.startDate,
        comparisonRange.endDate,
        projectId,
      ),
      loadCoverage(
        projectId,
        serpKeywordIds,
        filters.startDate,
        filters.endDate,
      ),
      loadCoverage(
        projectId,
        serpKeywordIds,
        comparisonRange.startDate,
        comparisonRange.endDate,
      ),
    ]);

  const allParticipantDomains = [
    ownDomain,
    ...competitors.map((row) => normalizeDomain(row.domain)),
  ];
  const fieldRanking = fieldVisibilityRanking(
    rows,
    keywords,
    volumeBySerpKeywordId,
    allParticipantDomains,
    coverage,
  );
  const rank =
    fieldRanking.findIndex((entry) => entry.domain === rivalDomain) + 1;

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
  const knownIn = (unknown: ReadonlySet<number>) =>
    keywords.filter((k) => !unknown.has(k.serpKeywordId));
  const unsure = (window: typeof current, id: number) =>
    window.unknownOwn.has(id) || window.unknownRival.has(id);

  const ownEntries = knownIn(current.unknownOwn).map((k) => ({
    rank: current.latest.get(k.serpKeywordId)?.own.position ?? null,
    volume: volumeBySerpKeywordId.get(k.serpKeywordId) ?? null,
  }));
  const rivalEntries = knownIn(current.unknownRival).map((k) => ({
    rank: current.latest.get(k.serpKeywordId)?.rival.position ?? null,
    volume: volumeBySerpKeywordId.get(k.serpKeywordId) ?? null,
  }));
  const ownEntriesBefore = knownIn(previous.unknownOwn).map((k) => ({
    rank: previous.latest.get(k.serpKeywordId)?.own.position ?? null,
    volume: volumeBySerpKeywordId.get(k.serpKeywordId) ?? null,
  }));
  const rivalEntriesBefore = knownIn(previous.unknownRival).map((k) => ({
    rank: previous.latest.get(k.serpKeywordId)?.rival.position ?? null,
    volume: volumeBySerpKeywordId.get(k.serpKeywordId) ?? null,
  }));

  const ownNow = summarize(ownEntries);
  const rivalNow = summarize(rivalEntries);
  const ownBefore = summarize(ownEntriesBefore);
  const rivalBefore = summarize(rivalEntriesBefore);

  const anyRivalPresence = keywords.filter(
    (k) =>
      (current.latest.get(k.serpKeywordId)?.rival.position ?? null) !== null,
  ).length;

  let ownWins = 0;
  let rivalWins = 0;
  let ties = 0;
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
    if (unknownNow) {
      /* No verdict against a position nobody saw. */
    } else if (state === "ahead") ownWins += 1;
    else if (state === "behind") rivalWins += 1;
    else if (state === "tie") ties += 1;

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
    rows,
    keywords,
    ownDomain,
    rivalDomain,
    shouldDownsampleToWeeks(filters.startDate, filters.endDate),
    coverage,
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
    duel: {
      visibility: {
        own: ownNow.visibility,
        rival: rivalNow.visibility,
        ownDeltaVsComparison: previous.lastMeasuredAt
          ? Math.round((ownNow.visibility - ownBefore.visibility) * 10) / 10
          : null,
        rivalDeltaVsComparison: previous.lastMeasuredAt
          ? Math.round((rivalNow.visibility - rivalBefore.visibility) * 10) / 10
          : null,
      },
      avgPosition: { own: ownNow.avgPosition, rival: rivalNow.avgPosition },
      coverage: {
        own: ownNow.coveragePct,
        rival: rivalNow.coveragePct,
        rivalOnlyKeywordCount: knownIn(current.unknownOwn).filter((k) => {
          const now = current.latest.get(k.serpKeywordId);
          return now?.own.position == null && now?.rival.position != null;
        }).length,
      },
      headToHead: { ownWins, rivalWins, ties },
    },
    series,
    keywords: keywordRowsOut,
    rivalPages,
    movements,
    compareSites: {
      ...summarizeCompareSites(rows, rivalDomain),
      keywords: compareSitesByKeyword(rows, keywords, rivalDomain),
    },
  };
}
