/**
 * The keyword gap (RANKH-53): which keywords competitors rank for and the own
 * site does not. Pure, so the rules are tested without a database and the page
 * can run the same code on the result it holds.
 */

import type {
  GapCounts,
  GapDomainRank,
  GapGscFigures,
  GapOwnSource,
  GapRow,
  GapState,
  GapView,
} from "../types/competitor-research";
import { normalizeSerpKeyword } from "./serp-keyword-normalize";

/**
 * A `shared` row is `weak` when the best competitor is MORE than this many
 * positions ahead of the own site (own 25 against 8 is 17 ahead: weak; own 12
 * against 8 is 4 ahead: not). A proposed default of the story, kept in one place.
 */
export const GAP_WEAK_DISTANCE = 10;

/** The last days of Search Console data that count as "the site gets impressions". */
export const GAP_GSC_WINDOW_DAYS = 90;

/** One compared list's entry for a keyword; `null` = not in the loaded rows. */
export type GapSide = { rank: number | null } | null;

export type ClassifyGapInput = {
  /** False when the own list could not be loaded: nothing can be said about the own site. */
  ownAvailable?: boolean;
  own: GapSide;
  /** One entry per compared competitor. */
  competitors: readonly GapSide[];
  /** Search Console figures of the keyword in the window, when there are any. */
  gsc: Pick<GapGscFigures, "impressions" | "position"> | null;
};

export type GapClassification = {
  state: GapState | null;
  weak: boolean;
  ownSource: GapOwnSource | null;
};

/**
 * - `missing`: a competitor ranks, the own site is not in the loaded rows and
 *   has no Search Console impressions in the window.
 * - `shared`: a competitor ranks and the own site ranks, in the loaded rows or
 *   with impressions.
 * - `own_only`: the own site ranks in the loaded rows, no competitor does.
 * - `weak`: a `shared` row where the best competitor is more than
 *   `GAP_WEAK_DISTANCE` positions ahead. The own position is the provider rank,
 *   or for a row known only from Search Console the measured position.
 *
 * A missing rank is not a rank of 0: a row whose rank the provider did not give
 * still counts as ranking, but it can never be `weak`.
 */
export function classifyGap(input: ClassifyGapInput): GapClassification {
  if (input.ownAvailable === false) {
    return { state: null, weak: false, ownSource: null };
  }
  const competitorRanks = input.competitors.filter(
    (side): side is { rank: number | null } => side !== null,
  );
  const ownInRows = input.own !== null;
  const hasImpressions = input.gsc !== null && input.gsc.impressions > 0;
  const ownSource: GapOwnSource | null = ownInRows
    ? "provider"
    : hasImpressions
      ? "gsc"
      : null;

  let state: GapState | null;
  if (competitorRanks.length > 0) {
    state = ownSource === null ? "missing" : "shared";
  } else {
    state = ownInRows ? "own_only" : null;
  }

  let weak = false;
  if (state === "shared") {
    const best = bestRank(competitorRanks.map((side) => side.rank));
    const own =
      ownSource === "provider"
        ? (input.own?.rank ?? null)
        : input.gsc!.position;
    weak = best !== null && own !== null && own - best > GAP_WEAK_DISTANCE;
  }
  return { state, weak, ownSource };
}

/** The best (lowest) rank among the known ones; null when none is known. */
export function bestRank(ranks: readonly (number | null)[]): number | null {
  let best: number | null = null;
  for (const rank of ranks) {
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return best;
}

/** What a loaded list holds per keyword; the parsed rows of `ranked_keywords`. */
export type GapListRow = {
  keyword: string;
  rank: number | null;
  volume: number | null;
  estimatedTraffic: number | null;
  cpc: number | null;
  rankingUrl: string | null;
  difficulty: number | null;
};

type Entry = GapDomainRank & {
  keyword: string;
  volume: number | null;
  cpc: number | null;
  difficulty: number | null;
};

/** One entry per normalised keyword: the best rank wins, a rank beats an unknown rank. */
function indexList(rows: readonly GapListRow[]): Map<string, Entry> {
  const byKeyword = new Map<string, Entry>();
  for (const row of rows) {
    const key = normalizeSerpKeyword(row.keyword);
    if (key === "") continue;
    const entry: Entry = {
      keyword: row.keyword.trim(),
      rank: row.rank,
      url: row.rankingUrl,
      estimatedTraffic: row.estimatedTraffic,
      volume: row.volume,
      cpc: row.cpc,
      difficulty: row.difficulty,
    };
    const known = byKeyword.get(key);
    if (
      !known ||
      (entry.rank !== null && (known.rank === null || entry.rank < known.rank))
    ) {
      byKeyword.set(key, entry);
    }
  }
  return byKeyword;
}

export type BuildGapInput = {
  /** The own site's rows; null when the list could not be loaded. */
  own: readonly GapListRow[] | null;
  /** One list per competitor, in the order requested; null when it could not be loaded. */
  competitors: readonly (readonly GapListRow[] | null)[];
  /** Search Console figures by normalised keyword (impressions above 0 only). */
  gsc: ReadonlyMap<string, GapGscFigures>;
  tracked: ReadonlySet<string>;
  saved: ReadonlySet<string>;
};

/** Every keyword in any loaded list, classified, sorted by volume (unknown last). */
export function buildGapRows(input: BuildGapInput): GapRow[] {
  const ownIndex = input.own ? indexList(input.own) : null;
  const competitorIndexes = input.competitors.map((list) =>
    list ? indexList(list) : null,
  );

  const keys = new Set<string>();
  for (const index of [ownIndex, ...competitorIndexes]) {
    if (index) for (const key of index.keys()) keys.add(key);
  }

  const rows: GapRow[] = [];
  for (const key of keys) {
    const own = ownIndex?.get(key) ?? null;
    const competitors = competitorIndexes.map(
      (index) => index?.get(key) ?? null,
    );
    const gsc = input.gsc.get(key) ?? null;
    const { state, weak, ownSource } = classifyGap({
      ownAvailable: ownIndex !== null,
      own,
      competitors,
      gsc,
    });
    const sources = [own, ...competitors].filter(
      (entry): entry is Entry => entry !== null,
    );
    const first = <T>(pick: (entry: Entry) => T | null): T | null => {
      for (const entry of sources) {
        const value = pick(entry);
        if (value !== null) return value;
      }
      return null;
    };
    rows.push({
      keyword: sources[0]!.keyword,
      normalizedKeyword: key,
      volume: first((entry) => entry.volume),
      difficulty: first((entry) => entry.difficulty),
      cpc: first((entry) => entry.cpc),
      state,
      weak,
      ownSource,
      ownRank: own?.rank ?? null,
      ownUrl: own?.url ?? null,
      ownEstimatedTraffic: own?.estimatedTraffic ?? null,
      competitors: competitors.map((entry) =>
        entry
          ? {
              rank: entry.rank,
              url: entry.url,
              estimatedTraffic: entry.estimatedTraffic,
            }
          : null,
      ),
      bestCompetitorRank: bestRank(
        competitors.map((entry) => entry?.rank ?? null),
      ),
      gsc,
      tracked: input.tracked.has(key),
      saved: input.saved.has(key),
    });
  }
  rows.sort(
    (a, b) =>
      (b.volume ?? -1) - (a.volume ?? -1) ||
      (a.normalizedKeyword < b.normalizedKeyword ? -1 : 1),
  );
  return rows;
}

/** Whether a row belongs to a tab. `weak` is a subset of `shared`. */
export function inView(row: GapRow, view: GapView): boolean {
  switch (view) {
    case "missing":
      return row.state === "missing";
    case "weak":
      return row.state === "shared" && row.weak;
    case "shared":
      return row.state === "shared";
    case "own_only":
      return row.state === "own_only";
  }
}

export function countGapRows(rows: readonly GapRow[]): GapCounts {
  const counts: GapCounts = { missing: 0, weak: 0, shared: 0, own_only: 0 };
  for (const row of rows) {
    if (row.state === "missing") counts.missing += 1;
    else if (row.state === "own_only") counts.own_only += 1;
    else if (row.state === "shared") {
      counts.shared += 1;
      if (row.weak) counts.weak += 1;
    }
  }
  return counts;
}

/**
 * The first label of each domain (`rivale.de` gives `rivale`), as brand terms
 * to hide: a keyword containing the competitor's name is about the brand, not
 * the topic. Distinct, at most `max`.
 */
export function firstLabels(domains: readonly string[], max: number): string[] {
  const labels: string[] = [];
  for (const domain of domains) {
    const label = domain.split(".")[0] ?? "";
    if (label !== "" && !labels.includes(label)) labels.push(label);
    if (labels.length >= max) break;
  }
  return labels;
}
