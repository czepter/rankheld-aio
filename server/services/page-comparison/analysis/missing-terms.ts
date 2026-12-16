import type {
  MissingTerm,
  TermCount,
  TermRowDto,
} from "~~/shared/types/page-comparison";

import { per1000 } from "./term-frequency";

export type TermList = { terms: TermCount[]; total: number; cutoff: number };

const MIN_RIVAL_COUNT = 3;
const asc = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function isMissingForOwn(
  ownCount: number | null,
  ownCutoff: number,
  rivalCounts: (number | null)[],
  minRivalCount = MIN_RIVAL_COUNT,
): boolean {
  if (ownCount !== null || rivalCounts.length === 0) return false;
  const needed = Math.max(minRivalCount, ownCutoff);
  return rivalCounts.every((count) => count !== null && count >= needed);
}

const maps = (lists: (TermList | null)[]) =>
  lists.map((list) => (list ? new Map(list.terms) : null));

function union(lists: (TermList | null)[]): string[] {
  const all = new Set<string>();
  for (const list of lists) {
    for (const [term] of list?.terms ?? []) all.add(term);
  }
  return [...all];
}

export function missingTerms(
  own: TermList,
  rivals: TermList[],
  opts: { limit?: number; minRivalCount?: number } = {},
): { items: MissingTerm[]; total: number } {
  const limit = opts.limit ?? 20;
  const [ownMap, ...rivalMaps] = maps([own, ...rivals]) as Map<
    string,
    number
  >[];
  const rows: { item: MissingTerm; mean: number }[] = [];
  for (const term of union(rivals)) {
    const counts = rivalMaps.map((map) => map.get(term) ?? null);
    if (
      !isMissingForOwn(
        ownMap!.get(term) ?? null,
        own.cutoff,
        counts,
        opts.minRivalCount,
      )
    ) {
      continue;
    }
    const raw = counts.map((count, i) => (count! / rivals[i]!.total) * 1000);
    rows.push({
      mean: raw.reduce((a, b) => a + b, 0) / raw.length,
      item: {
        term,
        ownPer1000: 0,
        rivalPer1000: counts.map((count, i) =>
          per1000(count!, rivals[i]!.total),
        ),
        rivalCounts: counts,
      },
    });
  }
  rows.sort((a, b) => b.mean - a.mean || asc(a.item.term, b.item.term));
  return {
    items: rows.slice(0, limit).map((row) => row.item),
    total: rows.length,
  };
}

export function termRows(
  pages: (TermList | null)[],
  opts: { limit?: number } = {},
): { rows: TermRowDto[]; total: number } {
  const limit = opts.limit ?? 100;
  const termMaps = maps(pages);
  const terms = union(pages);
  const rows = terms.map((term) => {
    const counts = termMaps.map((map) => (map ? (map.get(term) ?? 0) : null));
    const belowCutoff = termMaps.map((map) => map !== null && !map.has(term));
    const values = counts.map((count, i) =>
      count === null ? null : per1000(count, pages[i]!.total),
    );
    const own = pages[0];
    const rivalCounts = termMaps
      .slice(1)
      .filter((map): map is Map<string, number> => map !== null)
      .map((map) => map.get(term) ?? null);
    const row: TermRowDto = {
      term,
      counts,
      per1000: values,
      belowCutoff,
      missingForOwn: own
        ? isMissingForOwn(
            termMaps[0]!.get(term) ?? null,
            own.cutoff,
            rivalCounts,
          )
        : false,
    };
    return { row, sum: values.reduce<number>((a, b) => a + (b ?? 0), 0) };
  });
  rows.sort((a, b) => b.sum - a.sum || asc(a.row.term, b.row.term));
  return {
    rows: rows.slice(0, limit).map((entry) => entry.row),
    total: rows.length,
  };
}
