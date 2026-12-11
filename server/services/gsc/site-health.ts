import { componentLogger } from "#server/infra/logger";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as gscSitemapEventRepo from "#server/repositories/gsc-sitemap-event.repo";
import * as pageInspectionRepo from "#server/repositories/page-inspection-event.repo";

import {
  DAILY_INSPECTION_BUDGET_PER_PROPERTY,
  IMPRESSION_WINDOW_DAYS,
  MAX_CONSECUTIVE_INSPECTION_ERRORS,
  MIN_MS_BETWEEN_INSPECTIONS,
  selectInspectionTargets,
} from "./inspection-policy";
import { drainInspectionQuota, takeInspectionToken } from "./inspection-quota";
import {
  createSearchConsoleClient,
  SearchConsoleApiError,
  type SearchConsoleClient,
} from "./search-console-api";
import { recordInspection } from "./url-inspection";

const log = componentLogger("gscSiteHealth");

const DAY_MS = 86_400_000;
/** How far back an inspection still orders the pages. */
const INSPECTION_LOOKBACK_DAYS = 90;

export type GscSiteHealthResult =
  | {
      status: "skipped";
      reason: "no_property" | "no_connection" | "reauth_required";
    }
  | {
      /**
       * `done`: every due page was inspected or the budget ran out.
       * `quota`: Google's quota stopped the run. `errors`: the property kept
       * rejecting calls. `auth`: the connection needs the user.
       * `permission`: Google answered 403 (not a quota): the account lost
       * access to the property, so nothing more is tried today.
       */
      status: "done" | "quota" | "errors" | "auth" | "permission";
      sitemaps: number;
      sitemapsError: string | null;
      inspected: number;
      failed: number;
      due: number;
      /** Google's words for a `permission` stop. */
      message?: string;
    };

export type GscSiteHealthDependencies = {
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  createClient?: (
    connection: Parameters<typeof createSearchConsoleClient>[0],
  ) => Promise<SearchConsoleClient>;
  /** The property's inspection quota, shared with people's requests. */
  takeToken?: typeof takeInspectionToken;
  drainQuota?: typeof drainInspectionQuota;
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Pulls what Search Console knows about a property: the sitemaps it lists,
 * then the index status of the pages most due for a look. Every result is
 * written as it arrives, so a retried job skips what was already done.
 */
export async function runGscSiteHealth(
  projectGscPropertyId: number,
  dependencies: GscSiteHealthDependencies = {},
): Promise<GscSiteHealthResult> {
  const now = dependencies.now ?? (() => new Date());
  const sleep = dependencies.sleep ?? defaultSleep;
  const createClient = dependencies.createClient ?? createSearchConsoleClient;
  const takeToken = dependencies.takeToken ?? takeInspectionToken;
  const drainQuota = dependencies.drainQuota ?? drainInspectionQuota;

  const property =
    await gscPropertyRepo.findByIdWithConnection(projectGscPropertyId);
  if (!property) return { status: "skipped", reason: "no_property" };
  if (!property.gscConnection) {
    return { status: "skipped", reason: "no_connection" };
  }
  if (property.gscConnection.reauthRequiredAt) {
    return { status: "skipped", reason: "reauth_required" };
  }

  const client = await createClient(property.gscConnection);
  const { projectId, propertyUrl } = property;
  const result = {
    sitemaps: 0,
    sitemapsError: null as string | null,
    inspected: 0,
    failed: 0,
    due: 0,
  };

  /* Sitemaps: one request, one row per listed sitemap. */
  try {
    const listed = await client.listSitemaps(propertyUrl);
    const capturedAt = now();
    if (listed.length === 0) {
      await gscSitemapEventRepo.insertEmptyListing(
        projectId,
        projectGscPropertyId,
        capturedAt,
      );
    } else {
      await gscSitemapEventRepo.insertMany(
        listed.map((sitemap) => ({
          projectId,
          gscPropertyId: projectGscPropertyId,
          capturedAt,
          ...sitemap,
        })),
      );
    }
    result.sitemaps = listed.length;
  } catch (error) {
    if (!(error instanceof SearchConsoleApiError)) throw error;
    if (error.code === "AUTH") return { status: "auth", ...result };
    if (error.code === "PERMISSION") {
      return { status: "permission", ...result, message: error.message };
    }
    if (error.code === "QUOTA") return { status: "quota", ...result };
    // The sitemaps list failing says nothing about the inspections.
    result.sitemapsError = error.message;
    log.warn(
      { projectGscPropertyId, err: error },
      "could not read the sitemaps from Search Console",
    );
  }

  /* The owner can switch the nightly look at the pages off. */
  if (!property.urlInspectionRecheck) return { status: "done", ...result };

  /* Inspections: the pages most due, one at a time. */
  const startedAt = now();
  const candidates = await pageInspectionRepo.listInspectionCandidates({
    projectId,
    gscPropertyId: projectGscPropertyId,
    lookbackFrom: new Date(
      startedAt.getTime() - INSPECTION_LOOKBACK_DAYS * DAY_MS,
    ),
    impressionsFromDate: new Date(
      startedAt.getTime() - IMPRESSION_WINDOW_DAYS * DAY_MS,
    )
      .toISOString()
      .slice(0, 10),
  });
  const targets = selectInspectionTargets(candidates, {
    propertyUrl,
    now: startedAt,
    budget: DAILY_INSPECTION_BUDGET_PER_PROPERTY,
  });
  result.due = targets.length;

  let consecutiveErrors = 0;
  let first = true;
  for (const target of targets) {
    if (!first) await sleep(MIN_MS_BETWEEN_INSPECTIONS);
    first = false;

    /* Background runs leave a share of the day for people (see the quota). */
    const decision = await takeToken(projectGscPropertyId, "background");
    if (!decision.ok) return { status: "quota", ...result };

    try {
      const reading = await client.inspectUrl(target.url, propertyUrl);
      await recordInspection({
        projectId,
        pageId: target.pageId,
        reading,
        source: "schedule",
        requestedBy: null,
        capturedAt: now(),
      });
      result.inspected += 1;
      consecutiveErrors = 0;
    } catch (error) {
      if (!(error instanceof SearchConsoleApiError)) throw error;
      if (error.code === "AUTH") return { status: "auth", ...result };
      if (error.code === "PERMISSION") {
        log.warn(
          { projectGscPropertyId, err: error },
          "Search Console denied access to the property; stopping",
        );
        return { status: "permission", ...result, message: error.message };
      }
      if (error.code === "QUOTA") {
        await drainQuota(
          projectGscPropertyId,
          /minute/i.test(error.message) ? "minute" : "day",
        );
        return { status: "quota", ...result };
      }

      await pageInspectionRepo.insertInspection({
        pageId: target.pageId,
        projectId,
        capturedAt: now(),
        errorMessage: error.message,
      });
      result.failed += 1;
      consecutiveErrors += 1;
      if (consecutiveErrors >= MAX_CONSECUTIVE_INSPECTION_ERRORS) {
        log.warn(
          { projectGscPropertyId },
          "Search Console rejected the last inspections in a row; stopping",
        );
        return { status: "errors", ...result };
      }
    }
  }

  return { status: "done", ...result };
}
