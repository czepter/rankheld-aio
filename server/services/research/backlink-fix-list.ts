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

export async function attachOwnStatus(
  projectId: number,
  rows: BacklinkPageRow[],
): Promise<BrokenPageRow[]> {
  if (rows.length === 0) return [];
  const own = await pageStatusRepo.listStatusByProject(projectId);
  const byAddress = new Map<string, pageStatusRepo.PageStatusRow>();
  for (const page of own) {
    const key = comparableAddress(page.url);
    if (key === null) continue;
    const known = byAddress.get(key);
    // Two rows of one address (a trailing slash twice): the later check wins.
    if (
      !known ||
      (page.lastStatusCheckAt?.getTime() ?? 0) >
        (known.lastStatusCheckAt?.getTime() ?? 0)
    ) {
      byAddress.set(key, page);
    }
  }
  return rows.map((row) => {
    const key = row.url === null ? null : comparableAddress(row.url);
    const found = key === null ? undefined : byAddress.get(key);
    return {
      ...row,
      ownStatus: found?.statusCode ?? null,
      ownCheckedAt: found?.lastStatusCheckAt?.toISOString() ?? null,
      ownKnown: found !== undefined,
    };
  });
}
