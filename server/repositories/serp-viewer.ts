import { viewerSerpDepth } from "#server/repositories/account-quota.repo";

/**
 * What a project sees of a stored SERP (RANKH-106): the positions down to its
 * owner's current depth. Nothing is deleted or rewritten, so every day, old and
 * new, is cut the same way and a changed depth is not a ranking change.
 *
 * Every project-scoped read passes its rows through here, next to `visibleTo`.
 * Without a project (admin and system reads) rows come back as stored.
 *
 * Cut: the organic items, `resultCount` (never more than the items left) and
 * `topDomain` when it stood below the depth. SERP feature blocks are no organic
 * positions and stay as they are.
 */
export async function cutToViewer<Row extends object>(
  projectId: number | undefined,
  rows: Row[],
): Promise<Row[]> {
  if (projectId === undefined || rows.length === 0) return rows;
  const depth = await viewerSerpDepth(projectId);
  return rows.map((row) => cutRow(row, depth));
}

type CuttableRow = {
  items?: unknown;
  resultCount?: number;
  topDomain?: string | null;
  topDomainRank?: number | null;
};

function cutRow<Row extends object>(row: Row, depth: number): Row {
  const { items, resultCount, topDomainRank } = row as CuttableRow;
  if (!Array.isArray(items)) return row;
  const within = items.filter((item) => {
    const rank = (item as { rank?: unknown } | null)?.rank;
    return typeof rank !== "number" || rank <= depth;
  });
  const cut: CuttableRow = { items: within };
  if (within.length < items.length && resultCount !== undefined) {
    cut.resultCount = Math.min(resultCount, within.length);
  }
  if (typeof topDomainRank === "number" && topDomainRank > depth) {
    cut.topDomain = null;
    cut.topDomainRank = null;
  }
  return { ...row, ...cut };
}
