import * as pageRepo from "#server/repositories/page.repo";
import { asSystem } from "#server/services/context";
import { findProjectByIdAsSystem } from "#server/services/projects/ownership";

import type {
  PageRow,
  PageStateEventInsert,
  PageStatusCheckUpdate,
} from "#server/repositories/page.repo";

/**
 * Thin service wrappers for server/workers/processors/page-status-check.ts.
 * The processor keeps its crawl/Browserless/redirect-tracking logic; only
 * the database-touching steps route through here.
 */

export async function loadPageForStatusCheck(
  pageId: number,
): Promise<PageRow | null> {
  return pageRepo.findById(pageId);
}

/**
 * Resolve the effective rendering mode for a page: a page-level override
 * wins, otherwise fall back to the project's default. Moved verbatim from
 * `resolveRenderingMode` in server/workers/processors/page-status-check.ts —
 * the project lookup there was `db.query.projects.findFirst({ where: eq(
 * projects.id, page.projectId) })`, unscoped by user (workers have no user),
 * so it is now routed through `findProjectByIdAsSystem`.
 */
export async function resolveRenderingModeForPage(page: {
  projectId: number;
  renderingMode: string | null;
}): Promise<"static" | "dynamic"> {
  if (
    page.renderingMode &&
    ["static", "dynamic"].includes(page.renderingMode)
  ) {
    return page.renderingMode as "static" | "dynamic";
  }

  const project = await findProjectByIdAsSystem(
    asSystem("page-status-check"),
    page.projectId,
  );

  if (project?.renderingMode === "dynamic") {
    return "dynamic";
  }
  if (project?.renderingMode === "auto") {
    // Prefer dynamic checks for unknown rendering mode; fallback logic
    // handles missing Browserless configuration.
    return "dynamic";
  }

  return "static";
}

export async function updatePageAfterStatusCheck(
  pageId: number,
  values: PageStatusCheckUpdate,
): Promise<void> {
  await pageRepo.updateStatusCheckResult(pageId, values);
}

export async function recordPageStatusEvent(
  values: PageStateEventInsert,
): Promise<void> {
  await pageRepo.insertPageStateEvent(values);
}
