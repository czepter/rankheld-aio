import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { getLcpStatus } from "#server/services/cwv/report";
import { getProjectTopQueries } from "#server/services/performance/overview";
import { projectDomain } from "#server/services/serp/constants";
import { listTrackedKeywordMovements } from "#server/services/serp/list";
import { requireProjectAccess } from "#server/services/projects/access";
import { withDbRetry } from "#server/utils/db-retry";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { MoverRow, MoverSource } from "#shared/types/movers";
import {
  byLargestMovement,
  keywordMovement,
  movedUp,
} from "#shared/utils/rank-movement";

export type { MoverRow, MoverSource };

const TOP_PER_SOURCE = 4;

/**
 * The Overall board's cross-source "Größte Bewegungen".
 *
 * Each source contributes its own biggest movers and the row carries its
 * origin, because the movements are not comparable to each other: fourteen
 * SERP places and eight hundred clicks are different units, and ranking them
 * against one another would invent a precision nobody has. The list is a
 * merge of three short lists, not a global ranking.
 */
export async function getProjectMovers(
  userId: string,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<{ movers: MoverRow[] }> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const domain = projectDomain(project.rootUrl ?? "");

  const [topQueries, trackedKeywords, cwvRuns] = await Promise.all([
    withDbRetry(() => getProjectTopQueries(project.id, filters, now)),
    withDbRetry(() => listTrackedKeywordMovements(project.id, domain)),
    withDbRetry(() => cwvRunRepo.listLatestTwoLcpByProjectId(project.id)),
  ]);

  const movers: MoverRow[] = [];

  /* ── GSC: biggest click movements among the top queries ──────────────── */
  const byClickSwing = topQueries
    .filter((query) => typeof query.change === "number" && query.change !== 0)
    .sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0))
    .slice(0, TOP_PER_SOURCE);

  for (const query of byClickSwing) {
    const change = query.change ?? 0;
    movers.push({
      key: `gsc-query-${query.id}`,
      source: "gsc",
      label: query.query,
      // GSC's `change` on a query is a position delta with the same
      // positive-is-better convention the SERP DTO uses.
      delta: Number(change.toFixed(1)),
      unit: "Positionen",
      current:
        query.position === null ? "—" : `Pos. ${query.position.toFixed(1)}`,
      before: query.previousPosition,
      after: query.recentPosition,
      // `buildTopQueries` uses the raw query text as the id when there is no
      // keyword_queries row, and then there is no detail page to link to.
      path:
        query.id === query.query
          ? null
          : `/search-console/keywords/${encodeURIComponent(query.id)}`,
    });
  }

  /* ── SERP: biggest rank movements ────────────────────────────────────── */
  /* The SERP overview's rule (RANKH-148): leaving or entering the list
     counts, the biggest of each direction first. */
  const serpMoved = trackedKeywords.flatMap((keyword) => {
    const movement = keywordMovement(keyword);
    return movement ? [{ keyword, movement }] : [];
  });
  const byRankSwing = [true, false].flatMap((up) =>
    serpMoved
      .filter((row) => movedUp(row.movement) === up)
      .sort((a, b) => byLargestMovement(a.movement, b.movement))
      .slice(0, TOP_PER_SOURCE),
  );

  for (const { keyword, movement } of byRankSwing) {
    movers.push({
      key: `serp-${keyword.id}`,
      source: "serp",
      label: keyword.keyword,
      delta: movement.kind === "moved" ? movement.from - movement.to : null,
      movement,
      measuredOn: keyword.measuredOn,
      unit: "Plätze",
      current: keyword.position === null ? "—" : `Pos. ${keyword.position}`,
      before: movement.kind === "entered" ? null : movement.from,
      after: movement.kind === "left" ? null : movement.to,
      path: `/serp-tracking/rankings/${encodeURIComponent(keyword.id)}`,
    });
  }

  /* ── OnPage: LCP regressions between the two newest runs of a page ────── */
  const runsByPageId = new Map<number, (typeof cwvRuns)[number][]>();
  for (const run of cwvRuns) {
    const list = runsByPageId.get(run.pageId) ?? [];
    if (list.length < 2) list.push(run);
    runsByPageId.set(run.pageId, list);
  }

  const candidateLcpSwings: {
    pageId: number;
    latestLcp: number;
    previousLcp: number;
    delta: number;
  }[] = [];
  for (const [pageId, [latest, previous]] of runsByPageId) {
    if (!latest || !previous) continue;
    if (latest.lcp == null || previous.lcp == null) continue;

    const delta = latest.lcp - previous.lcp;
    // Sub-half-second wobble is measurement noise, not a movement worth
    // putting in front of somebody.
    if (Math.abs(delta) < 0.5) continue;

    candidateLcpSwings.push({
      pageId,
      latestLcp: latest.lcp,
      previousLcp: previous.lcp,
      delta: Number(delta.toFixed(1)),
    });
  }

  const topLcpSwings = candidateLcpSwings
    // Regressions (LCP went up) first — that's what needs attention.
    .sort((a, b) => b.delta - a.delta)
    .slice(0, TOP_PER_SOURCE);

  if (topLcpSwings.length > 0) {
    const pageRows = await pageRepo.findByProjectAndIdentifiers(
      project.id,
      topLcpSwings.map((swing) => swing.pageId),
      [],
    );
    const urlByPageId = new Map(pageRows.map((page) => [page.id, page.url]));
    const cuidByPageId = new Map(pageRows.map((page) => [page.id, page.cuid]));

    for (const swing of topLcpSwings) {
      movers.push({
        key: `onpage-lcp-${swing.pageId}`,
        source: "onpage",
        label: urlByPageId.get(swing.pageId) ?? `Seite ${swing.pageId}`,
        delta: swing.delta,
        unit: "s LCP",
        current: `${swing.latestLcp.toFixed(1)} s · ${
          getLcpStatus(swing.latestLcp) === "good"
            ? "Gut"
            : getLcpStatus(swing.latestLcp) === "needs-improvement"
              ? "Verbesserung nötig"
              : "Schlecht"
        }`,
        before: swing.previousLcp,
        after: swing.latestLcp,
        path: cuidByPageId.has(swing.pageId)
          ? `/onpage/pages/${cuidByPageId.get(swing.pageId)}`
          : null,
      });
    }
  }

  return { movers };
}
