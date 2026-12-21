import * as keyRepo from "#server/repositories/indexnow-key.repo";
import * as submissionRepo from "#server/repositories/indexnow-submission.repo";
import * as urlStateRepo from "#server/repositories/indexnow-url-state.repo";
import { isSystemContext } from "#server/services/context";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  indexNowHostsOf,
  indexNowKeyFileName,
  indexNowKeyLocation,
  INDEXNOW_AUTO_DAILY_CAP_MAX,
  INDEXNOW_AUTO_DAILY_CAP_MIN,
  INDEXNOW_MAX_URLS_PER_REQUEST,
  normalizeIndexNowUrl,
  type IndexNowHostState,
} from "~~/shared/utils/indexnow";

import { hostsFor, projectHosts } from "./hosts";
import { listLiveSitemapUrls } from "./sitemap-state";
import {
  defaultDeps,
  freshSitemapSince,
  generateKey,
  type IndexNowDeps,
} from "./submit";

export type IndexNowOverview = {
  /** False until a key was created; everything else is then empty. */
  configured: boolean;
  key: string | null;
  fileName: string | null;
  /** What the file has to contain: the key, nothing else. */
  fileContent: string | null;
  hosts: Array<IndexNowHostState & { fileUrl: string | null }>;
  keyCreatedAt: string | null;
  /** Null until URLs were sent once. */
  lastSubmissionAt: string | null;
  /** Accepted URLs of the last seven days. */
  urlsLast7Days: number;
  settings: { autoSubmit: boolean; autoDailyCap: number };
  /** Sitemap URLs a submission would send now. */
  pending: { new: number; changed: number; sitemapHasLastmod: boolean };
  limits: { maxUrlsPerRequest: number };
};

const MANUAL_STATE: IndexNowOverview["settings"] = {
  autoSubmit: false,
  autoDailyCap: 500,
};

function viewHosts(
  hosts: IndexNowHostState[],
  key: string | null,
): IndexNowOverview["hosts"] {
  return hosts.map((state) => ({
    ...state,
    fileUrl: key ? indexNowKeyLocation(state.host, key) : null,
  }));
}

export async function getOverview(
  actor: Actor,
  projectCuid: string,
  deps: Pick<IndexNowDeps, "now"> = defaultDeps,
): Promise<IndexNowOverview> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const row = await keyRepo.findByProjectId(project.id);

  if (!row) {
    return {
      configured: false,
      key: null,
      fileName: null,
      fileContent: null,
      hosts: viewHosts(hostsFor(project.rootUrl, { hosts: [] }), null),
      settings: MANUAL_STATE,
      pending: { new: 0, changed: 0, sitemapHasLastmod: false },
      keyCreatedAt: null,
      lastSubmissionAt: null,
      urlsLast7Days: 0,
      limits: { maxUrlsPerRequest: INDEXNOW_MAX_URLS_PER_REQUEST },
    };
  }

  const since = freshSitemapSince(deps.now());
  const hostNames = hostsFor(project.rootUrl, row).map((state) => state.host);
  const counts = await urlStateRepo.countPending(project.id, since, hostNames);
  const recent = await submissionRepo.recentStats(
    project.id,
    new Date(deps.now().getTime() - 7 * 86_400_000),
  );
  return {
    configured: true,
    keyCreatedAt: row.createdAt.toISOString(),
    lastSubmissionAt: recent.lastSentAt?.toISOString() ?? null,
    urlsLast7Days: recent.acceptedUrls,
    key: row.key,
    fileName: indexNowKeyFileName(row.key),
    fileContent: row.key,
    hosts: viewHosts(hostsFor(project.rootUrl, row), row.key),
    settings: { autoSubmit: row.autoSubmit, autoDailyCap: row.autoDailyCap },
    pending: {
      ...counts,
      sitemapHasLastmod: await urlStateRepo.hasRecentLastmod(
        project.id,
        since,
        hostNames,
      ),
    },
    limits: { maxUrlsPerRequest: INDEXNOW_MAX_URLS_PER_REQUEST },
  };
}

export async function createKey(
  actor: Actor,
  projectCuid: string,
): Promise<IndexNowOverview> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const hosts = indexNowHostsOf(project.rootUrl);
  if (hosts.length === 0) {
    throw new ServiceError(409, "The project's address is not a valid host");
  }

  const row = await keyRepo.insert({
    projectId: project.id,
    key: generateKey(),
    hosts: hosts.map((host) => ({
      host,
      verifiedAt: null,
      lastCheckedAt: null,
      lastError: null,
    })),
    createdBy: isSystemContext(actor) ? null : actor,
  });
  if (!row) {
    throw new ServiceError(409, "This project already has an IndexNow key");
  }
  return getOverview(actor, projectCuid);
}

/** Removes the key and what is known about each URL; the log stays. */
export async function deleteKey(
  actor: Actor,
  projectCuid: string,
): Promise<void> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  await urlStateRepo.deleteByProjectId(project.id);
  const removed = await keyRepo.deleteByProjectId(project.id);
  if (!removed) throw new ServiceError(404, "No IndexNow key");
}

/** Fetches the key file from the bare and the `www` host and stores the result. */
export async function verifyHosts(
  actor: Actor,
  projectCuid: string,
  deps: Pick<IndexNowDeps, "verifyKeyFile" | "now"> = defaultDeps,
): Promise<IndexNowOverview> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const row = await keyRepo.findByProjectId(project.id);
  if (!row) throw new ServiceError(404, "No IndexNow key");

  const now = deps.now().toISOString();
  const checked: IndexNowHostState[] = [];
  for (const state of hostsFor(project.rootUrl, row)) {
    const check = await deps.verifyKeyFile(state.host, row.key);
    checked.push(
      check.ok
        ? {
            host: state.host,
            verifiedAt: state.verifiedAt ?? now,
            lastCheckedAt: now,
            lastError: null,
          }
        : {
            host: state.host,
            verifiedAt: null,
            lastCheckedAt: now,
            lastError: check.error,
          },
    );
  }

  await keyRepo.updateHosts(project.id, checked);
  return getOverview(actor, projectCuid, deps);
}

export type IndexNowSettingsInput = {
  autoSubmit?: boolean;
  autoDailyCap?: number;
};

/**
 * Switching automatic submit on makes everything that exists now the starting
 * point, so the first run does not announce a whole site.
 */
export async function updateSettings(
  actor: Actor,
  projectCuid: string,
  input: IndexNowSettingsInput,
): Promise<IndexNowOverview> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const row = await keyRepo.findByProjectId(project.id);
  if (!row) throw new ServiceError(404, "No IndexNow key");

  if (
    input.autoDailyCap !== undefined &&
    (!Number.isInteger(input.autoDailyCap) ||
      input.autoDailyCap < INDEXNOW_AUTO_DAILY_CAP_MIN ||
      input.autoDailyCap > INDEXNOW_AUTO_DAILY_CAP_MAX)
  ) {
    throw new ServiceError(
      400,
      `The daily limit is between ${INDEXNOW_AUTO_DAILY_CAP_MIN} and ${INDEXNOW_AUTO_DAILY_CAP_MAX}`,
      { min: INDEXNOW_AUTO_DAILY_CAP_MIN, max: INDEXNOW_AUTO_DAILY_CAP_MAX },
    );
  }

  const switchedOn = input.autoSubmit === true && !row.autoSubmit;
  // With nothing crawled yet there is nothing to seed from; the first crawl
  // after switching on then sets the baseline instead.
  const baselinePending = switchedOn
    ? !(await seedBaseline(project.id, project.rootUrl))
    : input.autoSubmit === false
      ? false
      : undefined;

  await keyRepo.updateSettings(project.id, {
    ...(baselinePending !== undefined && { baselinePending }),
    ...(input.autoSubmit !== undefined && { autoSubmit: input.autoSubmit }),
    ...(input.autoDailyCap !== undefined && {
      autoDailyCap: input.autoDailyCap,
    }),
  });
  return getOverview(actor, projectCuid);
}

/** Whether there was a crawl to seed from. */
async function seedBaseline(
  projectId: number,
  rootUrl: string,
): Promise<boolean> {
  const own = new Set(projectHosts(rootUrl));
  const live = await listLiveSitemapUrls(projectId);
  const urls = [
    ...new Set(
      live.flatMap((url) => {
        const normalized = normalizeIndexNowUrl(url);
        return normalized.ok && own.has(normalized.host)
          ? [normalized.url]
          : [];
      }),
    ),
  ];
  const known = urls.length > 0 || (await urlStateRepo.hasAny(projectId));
  if (known) await urlStateRepo.seedBaseline(projectId, urls, new Date());
  return known;
}

/** Pager of the log. */
export async function listSubmissions(
  actor: Actor,
  projectCuid: string,
  page: { limit: number; offset: number },
) {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const [rows, total] = await Promise.all([
    submissionRepo.listByProjectId(project.id, page),
    submissionRepo.countByProjectId(project.id),
  ]);
  return {
    total,
    items: rows.map((row) => ({
      id: row.cuid,
      createdAt: row.createdAt.toISOString(),
      source: row.source,
      host: row.host,
      urlCount: row.urlCount,
      skippedCount: row.skippedCount,
      skipped: row.skipped,
      deferredCount: row.deferredCount,
      dailyCap: row.dailyCap,
      endpoint: row.endpoint,
      responseStatus: row.responseStatus,
      fallbackUsed: row.fallbackUsed,
      result: row.result,
      error: row.error,
    })),
  };
}
