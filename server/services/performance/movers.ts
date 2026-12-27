import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { getLcpStatus } from "#server/services/cwv/report";
import { getProjectTopQueries } from "#server/services/performance/overview";
import { projectDomain } from "#server/services/serp/constants";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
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

  const [topQueries, trackedKeywords] = await Promise.all([
    withDbRetry(() => getProjectTopQueries(project.id, filters, now)),
    withDbRetry(() => listTrackedKeywordDtos(project.id, domain)),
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
  const [pageRows, cwvRuns] = await Promise.all([
    pageRepo.listByProjectId(project.id),
    cwvRunRepo.listLatestTwoLcpByProjectId(project.id),
  ]);
  const urlByPageId = new Map(pageRows.map((page) => [page.id, page.url]));
  const cuidByPageId = new Map(pageRows.map((page) => [page.id, page.cuid]));

  const runsByPageId = new Map<number, (typeof cwvRuns)[number][]>();
  for (const run of cwvRuns) {
    const list = runsByPageId.get(run.pageId) ?? [];
    if (list.length < 2) list.push(run);
    runsByPageId.set(run.pageId, list);
  }

  const lcpSwings: MoverRow[] = [];
  for (const [pageId, [latest, previous]] of runsByPageId) {
    if (!latest || !previous) continue;
    if (latest.lcp == null || previous.lcp == null) continue;

    const delta = latest.lcp - previous.lcp;
    // Sub-half-second wobble is measurement noise, not a movement worth
    // putting in front of somebody.
    if (Math.abs(delta) < 0.5) continue;

    lcpSwings.push({
      key: `onpage-lcp-${pageId}`,
      source: "onpage",
      label: urlByPageId.get(pageId) ?? `Seite ${pageId}`,
      delta: Number(delta.toFixed(1)),
      unit: "s LCP",
      current: `${latest.lcp.toFixed(1)} s · ${
        getLcpStatus(latest.lcp) === "good"
          ? "Gut"
          : getLcpStatus(latest.lcp) === "needs-improvement"
            ? "Verbesserung nötig"
            : "Schlecht"
      }`,
      before: previous.lcp,
      after: latest.lcp,
      path: cuidByPageId.has(pageId)
        ? `/onpage/pages/${cuidByPageId.get(pageId)}`
        : null,
    });
  }

  movers.push(
    ...lcpSwings
      // Regressions (LCP went up) first — that's what needs attention.
      .sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))
      .slice(0, TOP_PER_SOURCE),
  );

  return { movers };
}
