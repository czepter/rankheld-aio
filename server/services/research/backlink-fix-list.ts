import * as pageStatusRepo from "#server/repositories/page-status.repo";
import type { BacklinkPageRow } from "~~/shared/types/backlink-tables";
import { comparableAddress } from "~~/shared/utils/comparable-address";

/**
 * The fix list of the own domain (RANKH-55): the top pages the provider last
 * saw as 4xx or 5xx, each with the status Rankheld measured itself and when.
 * The provider's address and the project's `pages` row are matched by
 * `comparableAddress` (scheme, `www.`, trailing slash and percent-encoding do
 * not make a different page), over one query for the whole project and one pass
 * over the rows, never one query per row. A page Rankheld does not know has
 * empty own fields.
 */
export type BrokenPageRow = BacklinkPageRow & {
  ownStatus: number | null;
  /** ISO 8601 of the last check of the page. */
  ownCheckedAt: string | null;
  /** The page is one of the project's `pages`. */
  ownKnown: boolean;
};

/**
 * How an address is looked up, the closest first: as written, then normalised
 * with its trailing slash, then without (`/alt/` may answer 404 where `/alt`
 * answers 200).
 */
const KEYS: ((url: string) => string | null)[] = [
  (url) => url,
  (url) => comparableAddress(url, { keepTrailingSlash: true }),
  (url) => comparableAddress(url),
];

type KeyedPages = Map<string, pageStatusRepo.PageStatusRow>[];

function keyedPages(own: pageStatusRepo.PageStatusRow[]): KeyedPages {
  return KEYS.map((keyOf) => {
    const byKey = new Map<string, pageStatusRepo.PageStatusRow>();
    for (const page of own) {
      const key = keyOf(page.url);
      if (key === null) continue;
      const known = byKey.get(key);
      // Two rows of one address (`http` and `https`): the later check wins.
      if (
        !known ||
        (page.lastStatusCheckAt?.getTime() ?? 0) >
          (known.lastStatusCheckAt?.getTime() ?? 0)
      ) {
        byKey.set(key, page);
      }
    }
    return byKey;
  });
}

function findPage(
  byAddress: KeyedPages,
  url: string,
): pageStatusRepo.PageStatusRow | undefined {
  for (const [i, keyOf] of KEYS.entries()) {
    const key = keyOf(url);
    const found = key === null ? undefined : byAddress[i]!.get(key);
    if (found) return found;
  }
  return undefined;
}

export async function attachOwnStatus(
  projectId: number,
  rows: BacklinkPageRow[],
): Promise<BrokenPageRow[]> {
  if (rows.length === 0) return [];
  const own = await pageStatusRepo.listStatusByProject(projectId);
  const byAddress = keyedPages(own);
  return rows.map((row) => {
    const found = row.url === null ? undefined : findPage(byAddress, row.url);
    return {
      ...row,
      ownStatus: found?.statusCode ?? null,
      ownCheckedAt: found?.lastStatusCheckAt?.toISOString() ?? null,
      ownKnown: found !== undefined,
    };
  });
}
