import { computeOwnPosition } from "#server/services/serp/own-positions";
import { toItems } from "#server/services/serp/ranking-shapes";

/**
 * Unit-test helper: a stored-ranking fixture (with its `items`) as the
 * own-position reads return it once the position is stored, i.e. without the
 * items and with the position of `domain` computed from them.
 */
export function withStoredOwn<Row extends { items: unknown }>(
  rows: readonly Row[],
  domain: string,
) {
  return rows.map(({ items, ...rest }) => ({
    ...rest,
    own: computeOwnPosition(toItems(items), domain),
  }));
}

/** The same rows as a reader sees them before the backfill reached them. */
export function withoutStoredOwn<Row extends { items: unknown }>(
  rows: readonly Row[],
) {
  return rows.map(({ items: _items, ...rest }) => ({ ...rest, own: null }));
}

/** `listItemsByUnitDates` over fixture rows, for the days without a stored position. */
export function itemsOfDays<
  Row extends { serpKeywordId: number; date: string; items: unknown },
>(rows: readonly Row[]) {
  return async (pairs: readonly { serpKeywordId: number; date: string }[]) =>
    rows
      .filter((row) =>
        pairs.some(
          (pair) =>
            pair.serpKeywordId === row.serpKeywordId && pair.date === row.date,
        ),
      )
      .map(({ serpKeywordId, date, items }) => ({
        serpKeywordId,
        date,
        items,
      }));
}
