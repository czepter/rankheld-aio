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
  /** Every row the provider has for the own site is loaded. Default true. */
  ownExhaustive?: boolean;
  /** Every compared competitor list is usable (some block loaded). Default true. */
  competitorsAvailable?: boolean;
  /** Every compared competitor list holds every row the provider has. Default true. */
  competitorsExhaustive?: boolean;
  /**
   * A competitor whose list lacks this keyword and is cut off may still rank
   * for it. Default: a list is not exhaustive and a competitor has no entry.
   */
  unseenCompetitor?: boolean;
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
  /**
   * The state cannot change if more rows were loaded. False when it rests on
   * the absence of a keyword from a list that is truncated or partial: a
   * `missing` row against an own list that is not exhaustive, an `own_only` row
   * against competitor lists that are not, and a `shared` row that such a list
   * could still turn weak. A row without a state is not certain.
   */
  certain: boolean;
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
 *
 * A keyword that is not in a list the provider cut off (a truncated or partial
 * list) may still be ranked by that domain, so absence proves nothing there:
 * `missing` is then uncertain, and `own_only` needs every competitor list to be
 * usable at all (otherwise the state is open: null) and exhaustive to be certain.
 * A `shared` row rests on ranks that were seen, and `weak` only gets stronger
 * with more rows. It is uncertain only while a competitor missing from the row
 * could still make it weak: its list is cut off and the own position is more
 * than `GAP_WEAK_DISTANCE` behind the best rank there is.
 */
export function classifyGap(input: ClassifyGapInput): GapClassification {
  if (input.ownAvailable === false) {
    return { state: null, weak: false, ownSource: null, certain: false };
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
    // Nobody in the loaded rows ranks. With a competitor list missing entirely
    // that is no answer.
    state =
      ownInRows && input.competitorsAvailable !== false ? "own_only" : null;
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
  const certain =
    state === "missing"
      ? input.ownExhaustive !== false
      : state === "own_only"
        ? input.competitorsExhaustive !== false
        : state === "shared" && (weak || !couldBecomeWeak(input, ownSource));
  return { state, weak, ownSource, certain };
}

/** Whether rows that were not loaded could turn this `shared` row into `weak`. */
function couldBecomeWeak(
  input: ClassifyGapInput,
  ownSource: GapOwnSource | null,
): boolean {
  const unseen =
    input.unseenCompetitor ??
    (input.competitorsExhaustive === false &&
      input.competitors.some((side) => side === null));
  const own =
    ownSource === "provider"
      ? (input.own?.rank ?? null)
      : (input.gsc?.position ?? null);
  return unseen && own !== null && own - 1 > GAP_WEAK_DISTANCE;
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

/** A loaded list: what it holds, and whether that is every row the provider has. */
export type GapList = {
  rows: readonly GapListRow[];
  /** Complete and not cut off at the requested number of rows. */
  exhaustive: boolean;
};

export type BuildGapInput = {
  /** The own site's list; null when nothing of it could be loaded. */
  own: GapList | null;
  /** One list per competitor, in the order requested; null when nothing of it could be loaded. */
  competitors: readonly (GapList | null)[];
  /** Search Console figures by normalised keyword (impressions above 0 only). */
  gsc: ReadonlyMap<string, GapGscFigures>;
  tracked: ReadonlySet<string>;
  saved: ReadonlySet<string>;
};

/** Every keyword in any loaded list, classified, sorted by volume (unknown last). */
export function buildGapRows(input: BuildGapInput): GapRow[] {
  const ownIndex = input.own ? indexList(input.own.rows) : null;
  const competitorIndexes = input.competitors.map((list) =>
    list ? indexList(list.rows) : null,
  );
  const ownExhaustive = input.own?.exhaustive ?? false;
  const competitorsAvailable = input.competitors.every((list) => list !== null);
  const competitorsExhaustive = input.competitors.every(
    (list) => list?.exhaustive === true,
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
    const { state, weak, ownSource, certain } = classifyGap({
      ownAvailable: ownIndex !== null,
      ownExhaustive,
      competitorsAvailable,
      competitorsExhaustive,
      unseenCompetitor: competitors.some(
        (entry, i) =>
          entry === null && input.competitors[i]?.exhaustive !== true,
      ),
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
      certain,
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

export function countGapRows(rows: readonly GapRow[]): {
  counts: GapCounts;
  uncertain: GapCounts;
  undecided: number;
} {
  const counts: GapCounts = { missing: 0, weak: 0, shared: 0, own_only: 0 };
  const uncertain: GapCounts = { missing: 0, weak: 0, shared: 0, own_only: 0 };
  let undecided = 0;
  for (const row of rows) {
    if (row.state === null) {
      undecided += 1;
      continue;
    }
    const views: GapView[] =
      row.state === "shared"
        ? row.weak
          ? ["shared", "weak"]
          : ["shared"]
        : [row.state];
    for (const view of views) {
      counts[view] += 1;
      if (!row.certain) uncertain[view] += 1;
    }
  }
  return { counts, uncertain, undecided };
}
