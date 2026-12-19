import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import { gateOfBingSite } from "#server/services/bing/status";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as projectRepo from "#server/repositories/project.repo";

export type { GscPropertyWithConnection } from "#server/repositories/gsc-property.repo";
export type { ProjectRow } from "#server/repositories/project.repo";

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the two bulk-fan-out
 * reads server/workers/lib/cron-scheduler.ts's schedulers used to run inline
 * against `#server/db` — moved verbatim (same query shape) into the
 * repository layer, exposed here so the scheduler stops importing
 * `#server/db` directly. Both are unscoped, system-level table scans (a cron
 * job has no per-request user to filter by), matching the original
 * `db.query.*.findMany()` calls exactly.
 */

/** Every GSC property joined with its OAuth connection (or `null` per-row if it has none). */
export async function listGscPropertiesWithConnection() {
  return gscPropertyRepo.findAllWithConnection();
}

/** Every project, unscoped by user. */
export async function listAllProjects() {
  return projectRepo.findAllForSystemFanout();
}

/** Every connected Google Analytics property with its connection. */
export async function listGaPropertiesForSync() {
  return analyticsSourceRepo.listActiveWithConnection();
}

/**
 * Every Bing site whose connection can be used (`sites`), and how many were
 * left out (`skipped`): a connection that needs the user would only fail again.
 */
export async function listBingSitesForSync() {
  const rows = await bingSiteRepo.listAllWithConnection();
  const sites = rows
    .filter((row) => gateOfBingSite(row) === "ok")
    .map((row) => row.site);
  return { sites, skipped: rows.length - sites.length };
}
