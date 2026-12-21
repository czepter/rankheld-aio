import { componentLogger } from "#server/infra/logger";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as pageInspectionRepo from "#server/repositories/page-inspection-event.repo";
import { isSystemContext, type Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { notifyGscAuthExpired } from "#server/workers/lib/gsc-auth-expired-notification";
import {
  isUrlInProperty,
  propertyTypeOf,
} from "~~/shared/utils/gsc-property-match";
import type {
  InspectionQuotaInfo,
  InspectionSource,
  InspectionTargetResult,
  UrlInspectionRecord,
} from "~~/shared/types/inspection";

import { diffInspection } from "./inspection-diff";
import {
  drainInspectionQuota,
  getInspectionQuota,
  takeInspectionToken,
} from "./inspection-quota";
import {
  createSearchConsoleClient,
  INSPECTION_LANGUAGE_CODE,
  SearchConsoleApiError,
  type InspectionReading,
  type SearchConsoleClient,
} from "./search-console-api";
import { MESSAGES } from "./url-inspection-messages";
import { toUrlInspectionRecord } from "./url-inspection-record";

const log = componentLogger("urlInspection");

/** One call inspects at most this many pages. */
export const MAX_INSPECTION_TARGETS = 10;
export const DEFAULT_HISTORY_LIMIT = 20;
export const MAX_HISTORY_LIMIT = 100;

const notConnected = () =>
  new ServiceError(409, "Google Search Console is not connected", {
    code: "gsc_not_connected",
  });

export type UrlInspectionDependencies = {
  now?: () => Date;
  createClient?: (
    connection: Parameters<typeof createSearchConsoleClient>[0],
  ) => Promise<SearchConsoleClient>;
  takeToken?: typeof takeInspectionToken;
  drainQuota?: typeof drainInspectionQuota;
  notifyAuthExpired?: typeof notifyGscAuthExpired;
  /** How long one request to Google may take. */
  requestTimeoutMs?: number;
  /** How long the whole call may take; targets after it come back failed. */
  deadlineMs?: number;
};

/** How far back the previous reading of a page is looked for. */
const DIFF_LOOKBACK_DAYS = 365;

export const REQUEST_TIMEOUT_MS = 20_000;
export const CALL_DEADLINE_MS = 60_000;

/** Rejects with `onTimeout()` when `work` is not done in `ms`. */
function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  onTimeout: () => Error,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/* ── Recording ─────────────────────────────────────────────────────────── */

/**
 * Stores one inspection and the names of the readings that differ from the
 * page's previous successful one. Used by every path that asks Google, so
 * the history reads the same whoever asked.
 */
export async function recordInspection(args: {
  projectId: number;
  pageId: number;
  reading: InspectionReading;
  source: InspectionSource;
  requestedBy: string | null;
  capturedAt: Date;
}) {
  const previous = await pageInspectionRepo.findLatestSuccessfulForPage(
    args.pageId,
    new Date(args.capturedAt.getTime() - DIFF_LOOKBACK_DAYS * 86_400_000),
  );
  return pageInspectionRepo.insertInspectionReturning({
    pageId: args.pageId,
    projectId: args.projectId,
    capturedAt: args.capturedAt,
    ...args.reading,
    errorMessage: null,
    source: args.source,
    requestedBy: args.requestedBy,
    changedFields: diffInspection(previous, args.reading),
  });
}

/* ── Inspecting ────────────────────────────────────────────────────────── */

export type InspectUrlsInput = {
  /** Cuids of pages of the project. */
  pageIds?: string[];
  urls?: string[];
  source: Exclude<InspectionSource, "schedule">;
};

type Target = {
  page: pageRepo.PageRow | null;
  url: string;
  /** Set when the target is settled before Google is asked. */
  settled?: InspectionTargetResult;
};

const unique = <T>(values: T[]) => [...new Set(values)];

/** `/a` and `/a/` are the same page to the crawl; either may be stored. */
function urlVariants(url: string): string[] {
  const swapped = url.endsWith("/") ? url.slice(0, -1) : `${url}/`;
  return swapped === "" ? [url] : [url, swapped];
}

/**
 * Asks Google about 1 to 10 pages of a project and stores the answers.
 *
 * Per target, in this order: the property check (no request for an address
 * Google would refuse), the quota, the request, parse, diff, insert. One
 * failing target does not fail the call. A page cuid that is not a page of
 * the project fails the whole call with 404 before anything is spent.
 */
export async function inspectUrls(
  actor: Actor,
  projectCuid: string,
  input: InspectUrlsInput,
  dependencies: UrlInspectionDependencies = {},
): Promise<{ results: InspectionTargetResult[] }> {
  const now = dependencies.now ?? (() => new Date());
  const createClient = dependencies.createClient ?? createSearchConsoleClient;
  const takeToken = dependencies.takeToken ?? takeInspectionToken;
  const drainQuota = dependencies.drainQuota ?? drainInspectionQuota;
  const notifyAuthExpired =
    dependencies.notifyAuthExpired ?? notifyGscAuthExpired;
  const requestTimeoutMs = dependencies.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const deadlineMs = dependencies.deadlineMs ?? CALL_DEADLINE_MS;
  const startedAt = now().getTime();

  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );

  const pageCuids = unique(input.pageIds ?? []);
  const urls = unique((input.urls ?? []).map((url) => url.trim()));
  if (urls.some((url) => url === "")) {
    throw new ServiceError(400, "An address is empty", {
      code: "invalid_targets",
    });
  }
  const total = pageCuids.length + urls.length;
  if (total < 1 || total > MAX_INSPECTION_TARGETS) {
    throw new ServiceError(
      400,
      `Inspect between 1 and ${MAX_INSPECTION_TARGETS} pages per call`,
      { code: "invalid_targets" },
    );
  }

  const pagesByCuid = new Map(
    (await pageRepo.findByProjectAndCuids(project.id, pageCuids)).map(
      (page) => [page.cuid, page],
    ),
  );
  if (pageCuids.some((cuid) => !pagesByCuid.has(cuid))) {
    throw new ServiceError(404, "Page not found");
  }

  const property = await gscPropertyRepo.findByProjectIdWithConnection(
    project.id,
  );
  if (!property?.gscConnection) throw notConnected();
  const propertyType = propertyTypeOf(property.propertyUrl);
  const inProperty = (url: string) =>
    isUrlInProperty(url, property.propertyUrl, propertyType);

  /* Settle what needs no request. */
  const knownByUrl = new Map<string, pageRepo.PageRow>();
  const candidateUrls = urls.filter(inProperty);
  if (candidateUrls.length > 0) {
    const found = await pageRepo.findByProjectAndIdentifiers(
      project.id,
      [],
      unique(candidateUrls.flatMap(urlVariants)),
    );
    for (const page of found) knownByUrl.set(page.url, page);
  }

  const resolved: Target[] = [
    ...pageCuids.map((cuid): Target => {
      const page = pagesByCuid.get(cuid)!;
      return { page, url: page.url };
    }),
    ...urls.map((url): Target => {
      const page =
        knownByUrl.get(url) ??
        urlVariants(url)
          .map((variant) => knownByUrl.get(variant))
          .find((candidate) => candidate !== undefined) ??
        null;
      return { page, url: page?.url ?? url };
    }),
  ];
  // A cuid and an address (or two spellings of one address) can name the
  // same page: ask Google once.
  const seen = new Set<string>();
  const targets = resolved.filter((target) => {
    const identity = target.page
      ? `page:${target.page.id}`
      : `url:${target.url}`;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
  for (const target of targets) {
    const base = { pageId: target.page?.cuid ?? null, url: target.url };
    if (!inProperty(target.url)) {
      target.settled = {
        ...base,
        status: "outside_property",
        message: MESSAGES.outside.text,
        messageKey: MESSAGES.outside.key,
      };
    } else if (!target.page) {
      target.settled = {
        ...base,
        status: "unknown_page",
        message: MESSAGES.unknownPage.text,
        messageKey: MESSAGES.unknownPage.key,
      };
    }
  }

  /* Ask Google for the rest, one at a time. */
  const requestedBy = isSystemContext(actor) ? null : actor;
  const reauthNeeded = property.gscConnection.reauthRequiredAt !== null;
  let stop: "quota-day" | "quota-minute" | "reauth" | "permission" | null =
    reauthNeeded ? "reauth" : null;
  let client: SearchConsoleClient | null = null;
  const results: InspectionTargetResult[] = [];

  for (const target of targets) {
    if (target.settled) {
      results.push(target.settled);
      continue;
    }
    const page = target.page!;
    const base = { pageId: page.cuid, url: page.url };

    if (stop === "reauth") {
      results.push({
        ...base,
        status: "reauth_required",
        message: MESSAGES.reauth.text,
        messageKey: MESSAGES.reauth.key,
      });
      continue;
    }
    if (stop === "quota-day" || stop === "quota-minute") {
      const message =
        stop === "quota-day" ? MESSAGES.quotaDay : MESSAGES.quotaMinute;
      results.push({
        ...base,
        status: "quota_exceeded",
        message: message.text,
        messageKey: message.key,
      });
      continue;
    }
    if (stop === "permission") {
      results.push({
        ...base,
        status: "failed",
        message: MESSAGES.permission.text,
        messageKey: MESSAGES.permission.key,
      });
      continue;
    }

    if (now().getTime() - startedAt >= deadlineMs) {
      results.push({
        ...base,
        status: "failed",
        message: MESSAGES.timeout.text,
        messageKey: MESSAGES.timeout.key,
      });
      continue;
    }

    const decision = await takeToken(property.propertyUrl, "user");
    if (!decision.ok) {
      stop = decision.reason === "minute" ? "quota-minute" : "quota-day";
      const message =
        stop === "quota-day" ? MESSAGES.quotaDay : MESSAGES.quotaMinute;
      results.push({
        ...base,
        status: "quota_exceeded",
        message: message.text,
        messageKey: message.key,
      });
      continue;
    }

    try {
      client ??= await createClient(property.gscConnection);
      const reading = await withTimeout(
        client.inspectUrl(
          page.url,
          property.propertyUrl,
          INSPECTION_LANGUAGE_CODE,
        ),
        requestTimeoutMs,
        () => new SearchConsoleApiError(MESSAGES.timeout.text, "TIMEOUT"),
      );
      const row = await recordInspection({
        projectId: project.id,
        pageId: page.id,
        reading,
        source: input.source,
        requestedBy,
        capturedAt: now(),
      });
      results.push({
        ...base,
        status: "ok",
        inspection: toUrlInspectionRecord(row, page),
      });
    } catch (error) {
      if (!(error instanceof SearchConsoleApiError)) {
        log.error(
          { err: error, projectId: project.id },
          "inspecting a page failed unexpectedly",
        );
        results.push({
          ...base,
          status: "failed",
          message: MESSAGES.failed.text,
          messageKey: MESSAGES.failed.key,
        });
        continue;
      }
      if (error.code === "AUTH") {
        stop = "reauth";
        await notifyAuthExpired({
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-url-inspection",
        });
        results.push({
          ...base,
          status: "reauth_required",
          message: MESSAGES.reauth.text,
          messageKey: MESSAGES.reauth.key,
        });
      } else if (error.code === "QUOTA") {
        // Google's 429 is the authority: it empties the bucket it concerns.
        const perMinute = /minute/i.test(error.message);
        stop = perMinute ? "quota-minute" : "quota-day";
        await drainQuota(property.propertyUrl, perMinute ? "minute" : "day");
        const message = perMinute ? MESSAGES.quotaMinute : MESSAGES.quotaDay;
        results.push({
          ...base,
          status: "quota_exceeded",
          message: message.text,
          messageKey: message.key,
        });
      } else if (error.code === "PERMISSION") {
        stop = "permission";
        results.push({
          ...base,
          status: "failed",
          message: MESSAGES.permission.text,
          messageKey: MESSAGES.permission.key,
        });
      } else if (error.code === "TIMEOUT") {
        results.push({
          ...base,
          status: "failed",
          message: MESSAGES.timeout.text,
          messageKey: MESSAGES.timeout.key,
        });
      } else {
        // Google's own words are external data: the message, not the key.
        results.push({
          ...base,
          status: "failed",
          message: error.message,
          messageKey: MESSAGES.failed.key,
        });
      }
    }
  }

  return { results };
}

/* ── Reading ───────────────────────────────────────────────────────────── */

export type UrlInspectionHistory = { items: UrlInspectionRecord[] };

/**
 * Stored inspections, newest first: one page's history with `pageId` (a
 * cuid), otherwise the project's most recent ones.
 */
export async function listUrlInspections(
  actor: Actor,
  projectCuid: string,
  options: { pageId?: string; limit?: number } = {},
): Promise<UrlInspectionHistory> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const limit = Math.min(
    Math.max(Math.trunc(options.limit ?? DEFAULT_HISTORY_LIMIT), 1),
    MAX_HISTORY_LIMIT,
  );

  if (options.pageId !== undefined) {
    const [page] = await pageRepo.findByProjectAndCuids(project.id, [
      options.pageId,
    ]);
    if (!page) throw new ServiceError(404, "Page not found");
    const rows = await pageInspectionRepo.listHistoryForPage(page.id, limit);
    return { items: rows.map((row) => toUrlInspectionRecord(row, page)) };
  }

  const rows = await pageInspectionRepo.listRecentForProject(project.id, limit);
  const pages = await pageRepo.findByProjectAndIdentifiers(
    project.id,
    unique(rows.map((row) => row.pageId)),
    [],
  );
  const pageById = new Map(pages.map((page) => [page.id, page]));
  return {
    items: rows.map((row) =>
      toUrlInspectionRecord(row, pageById.get(row.pageId) ?? null),
    ),
  };
}

/* ── Quota and settings ────────────────────────────────────────────────── */

async function requireProperty(projectId: number) {
  const property =
    await gscPropertyRepo.findByProjectIdWithConnection(projectId);
  if (!property) throw notConnected();
  return property;
}

/** What is left of the property's inspections today, by Rankheld's count. */
export async function getUrlInspectionQuota(
  actor: Actor,
  projectCuid: string,
): Promise<InspectionQuotaInfo> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const property = await requireProperty(project.id);
  return {
    ...(await getInspectionQuota(property.propertyUrl)),
    recheckEnabled: property.urlInspectionRecheck,
  };
}

/** Turns the nightly re-inspection of the project's pages on or off. */
export async function setUrlInspectionRecheck(
  actor: Actor,
  projectCuid: string,
  enabled: boolean,
): Promise<{ recheckEnabled: boolean }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const updated = await gscPropertyRepo.setUrlInspectionRecheckByProjectId(
    project.id,
    enabled,
  );
  if (!updated) throw notConnected();
  return { recheckEnabled: enabled };
}
