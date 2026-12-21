import { randomBytes } from "node:crypto";

import * as keyRepo from "#server/repositories/indexnow-key.repo";
import * as submissionRepo from "#server/repositories/indexnow-submission.repo";
import * as urlStateRepo from "#server/repositories/indexnow-url-state.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { isSystemContext } from "#server/services/context";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import type { ProjectRow } from "#server/repositories/project.repo";
import {
  indexNowErrorForStatus,
  indexNowKeyLocation,
  INDEXNOW_ENDPOINT,
  INDEXNOW_FALLBACK_ENDPOINT,
  INDEXNOW_MAX_STORED_SKIPPED,
  INDEXNOW_MAX_URLS_PER_REQUEST,
  INDEXNOW_SITEMAP_FRESH_DAYS,
  type IndexNowErrorCode,
  type IndexNowHostState,
  type IndexNowResult,
  type IndexNowSkippedUrl,
  type IndexNowSource,
  normalizeIndexNowUrl,
} from "~~/shared/utils/indexnow";

import {
  hostsFor,
  isStale,
  isTransientKeyFileError,
  projectHosts,
  verifiedHosts,
} from "./hosts";
import { safeFetchTransport, type IndexNowTransport } from "./transport";
import { verifyKeyFile, type KeyFileVerifier } from "./verify";

/** The two outside effects, replaceable so tests never reach a network. */
export type IndexNowDeps = {
  transport: IndexNowTransport;
  verifyKeyFile: KeyFileVerifier;
  now: () => Date;
};

export const defaultDeps: IndexNowDeps = {
  transport: safeFetchTransport,
  verifyKeyFile,
  now: () => new Date(),
};

export type Candidate = { url: string; lastmod: Date | null };

export type SubmissionSummary = {
  cuid: string;
  host: string;
  urlCount: number;
  endpoint: string;
  responseStatus: number | null;
  fallbackUsed: boolean;
  result: IndexNowResult;
  error: IndexNowErrorCode | null;
};

export type SubmitResult = {
  /** URLs a search engine accepted. */
  sent: number;
  /** All URLs left out, `skipped` shows the first 200. */
  skippedCount: number;
  skipped: IndexNowSkippedUrl[];
  /** Sitemap URLs that did not fit and stay pending. */
  remaining: number;
  submissions: SubmissionSummary[];
};

export type SubmitInput = {
  source: IndexNowSource;
  urls?: string[];
  pageIds?: number[];
  sitemap?: "new" | "new_and_changed";
};

export function freshSitemapSince(now: Date): Date {
  return new Date(
    now.getTime() - INDEXNOW_SITEMAP_FRESH_DAYS * 24 * 60 * 60 * 1000,
  );
}

function refuse409(hosts: IndexNowHostState[]): never {
  throw new ServiceError(409, "The key file is not confirmed yet", {
    reason: "no_verified_host",
    hosts,
  });
}

/**
 * Checks every verified host whose last check is old, and stores what it finds.
 * A host loses its verification when its key file is gone or wrong. A check
 * that could not reach the file (no answer, a 5xx) keeps it, notes the error
 * and leaves the check due, so the next run tries again.
 */
export async function recheckStaleHosts(
  project: ProjectRow,
  row: keyRepo.IndexNowKeyRow,
  deps: IndexNowDeps,
): Promise<IndexNowHostState[]> {
  const now = deps.now();
  const hosts = hostsFor(project.rootUrl, row);
  let changed = false;

  const next: IndexNowHostState[] = [];
  for (const state of hosts) {
    if (!isStale(state, now)) {
      next.push(state);
      continue;
    }
    changed = true;
    const check = await deps.verifyKeyFile(state.host, row.key);
    if (check.ok) {
      next.push({
        ...state,
        lastCheckedAt: now.toISOString(),
        lastError: null,
      });
    } else if (isTransientKeyFileError(check.error)) {
      next.push({ ...state, lastError: check.error });
    } else {
      next.push({
        ...state,
        verifiedAt: null,
        lastCheckedAt: now.toISOString(),
        lastError: check.error,
      });
    }
  }

  if (changed) await keyRepo.updateHosts(project.id, next);
  return next;
}

type Dispatched = {
  endpoint: string;
  status: number | null;
  fallbackUsed: boolean;
  result: IndexNowResult;
  error: IndexNowErrorCode | null;
};

function classify(
  status: number | null,
  failure: "timeout" | "network_error" | null,
): Pick<Dispatched, "result" | "error"> {
  if (status === 200 || status === 202) {
    return { result: "accepted", error: null };
  }
  if (status === null) {
    return { result: "failed", error: failure ?? "network_error" };
  }
  const error = indexNowErrorForStatus(status);
  // A 4xx is an answer about the request, not a failure to get one.
  return {
    result: status >= 400 && status < 500 ? "rejected" : "failed",
    error,
  };
}

/**
 * The shared endpoint first. A network error, a timeout or a 5xx earns one
 * retry at one engine's own endpoint; a 4xx is an answer and is not retried.
 */
async function sendWithFallback(
  transport: IndexNowTransport,
  body: Parameters<IndexNowTransport>[1],
): Promise<Dispatched> {
  const first = await transport(INDEXNOW_ENDPOINT, body);
  const firstFailed =
    first.failure !== null || (first.status !== null && first.status >= 500);

  if (!firstFailed) {
    return {
      endpoint: INDEXNOW_ENDPOINT,
      status: first.status,
      fallbackUsed: false,
      ...classify(first.status, first.failure),
    };
  }

  const second = await transport(INDEXNOW_FALLBACK_ENDPOINT, body);
  return {
    endpoint: INDEXNOW_FALLBACK_ENDPOINT,
    status: second.status,
    fallbackUsed: true,
    ...classify(second.status, second.failure),
  };
}

export type DispatchMeta = {
  source: IndexNowSource;
  requestedBy: string | null;
  deferredCount?: number;
  dailyCap?: number | null;
};

/**
 * Sends candidates for one project, one request per verified host. `hosts` is
 * the state after `recheckStaleHosts`. Throws 409 when no host is verified,
 * before anything is sent.
 */
export async function dispatchCandidates(
  project: ProjectRow,
  row: keyRepo.IndexNowKeyRow,
  hosts: IndexNowHostState[],
  candidates: Candidate[],
  meta: DispatchMeta,
  deps: IndexNowDeps,
): Promise<Omit<SubmitResult, "remaining">> {
  const verified = new Set(
    hosts.filter((state) => state.verifiedAt).map((state) => state.host),
  );
  if (verified.size === 0) refuse409(hosts);

  const skipped: IndexNowSkippedUrl[] = [];
  const known = new Set(hosts.map((state) => state.host));
  const byHost = new Map<string, Candidate[]>();
  const seen = new Set<string>();

  for (const candidate of candidates) {
    const normalized = normalizeIndexNowUrl(candidate.url);
    if (!normalized.ok) {
      skipped.push({ url: candidate.url, reason: "invalid_url" });
      continue;
    }
    if (seen.has(normalized.url)) continue;
    seen.add(normalized.url);

    if (!known.has(normalized.host)) {
      skipped.push({ url: normalized.url, reason: "foreign_host" });
    } else if (!verified.has(normalized.host)) {
      skipped.push({ url: normalized.url, reason: "host_not_verified" });
    } else {
      const group = byHost.get(normalized.host) ?? [];
      group.push({ url: normalized.url, lastmod: candidate.lastmod });
      byHost.set(normalized.host, group);
    }
  }

  const submissions: SubmissionSummary[] = [];
  let sent = 0;
  let first = true;

  for (const [host, group] of byHost) {
    const outcome = await sendWithFallback(deps.transport, {
      host,
      key: row.key,
      keyLocation: indexNowKeyLocation(host, row.key),
      urlList: group.map((entry) => entry.url),
    });

    const stored = await submissionRepo.insert({
      projectId: project.id,
      host,
      source: meta.source,
      urlCount: group.length,
      // The first row of a run carries what was left out and what waits.
      skippedCount: first ? skipped.length : 0,
      skipped: first ? skipped.slice(0, INDEXNOW_MAX_STORED_SKIPPED) : [],
      deferredCount: first ? (meta.deferredCount ?? 0) : 0,
      dailyCap: meta.dailyCap ?? null,
      endpoint: outcome.endpoint,
      responseStatus: outcome.status,
      fallbackUsed: outcome.fallbackUsed,
      result: outcome.result,
      error: outcome.error,
      requestedBy: meta.requestedBy,
      createdAt: deps.now(),
    });
    first = false;

    if (outcome.result === "accepted") {
      sent += group.length;
      await urlStateRepo.markSubmitted(project.id, group, deps.now());
    }

    submissions.push({
      cuid: stored.cuid,
      host,
      urlCount: group.length,
      endpoint: outcome.endpoint,
      responseStatus: outcome.status,
      fallbackUsed: outcome.fallbackUsed,
      result: outcome.result,
      error: outcome.error,
    });
  }

  return {
    sent,
    skippedCount: skipped.length,
    skipped: skipped.slice(0, INDEXNOW_MAX_STORED_SKIPPED),
    submissions,
  };
}

async function requireKey(
  project: ProjectRow,
): Promise<keyRepo.IndexNowKeyRow> {
  const row = await keyRepo.findByProjectId(project.id);
  if (!row) {
    throw new ServiceError(409, "This project has no IndexNow key yet", {
      reason: "no_key",
    });
  }
  return row;
}

/** The URLs a request names, before any of them is checked. */
async function expand(
  project: ProjectRow,
  input: SubmitInput,
  now: Date,
  /** The hosts whose sitemap URLs a search engine can be told about. */
  hosts: string[],
): Promise<{ candidates: Candidate[]; remaining: number }> {
  const candidates: Candidate[] = [];
  for (const url of input.urls ?? []) candidates.push({ url, lastmod: null });
  if (input.pageIds?.length) {
    for (const url of await pageRepo.findUrlsByIds(project.id, input.pageIds)) {
      candidates.push({ url, lastmod: null });
    }
  }

  if (candidates.length > INDEXNOW_MAX_URLS_PER_REQUEST) {
    throw tooMany();
  }

  let remaining = 0;
  if (input.sitemap) {
    const since = freshSitemapSince(now);
    const room = INDEXNOW_MAX_URLS_PER_REQUEST - candidates.length;
    const pending = await urlStateRepo.listPending(
      project.id,
      since,
      input.sitemap,
      room,
      hosts,
    );
    for (const entry of pending) {
      candidates.push({ url: entry.url, lastmod: entry.sitemapLastmod });
    }
    const counts = await urlStateRepo.countPending(project.id, since, hosts);
    const total =
      input.sitemap === "new" ? counts.new : counts.new + counts.changed;
    remaining = Math.max(0, total - pending.length);
  }

  return { candidates, remaining };
}

function tooMany() {
  return new ServiceError(
    400,
    `At most ${INDEXNOW_MAX_URLS_PER_REQUEST} URLs per submission`,
    { limit: INDEXNOW_MAX_URLS_PER_REQUEST },
  );
}

/** What a submission would do, without sending anything. */
export type SubmitPreview = {
  /** Per host: how many URLs would go out. */
  hosts: Array<{ host: string; urlCount: number }>;
  wouldSend: number;
  skippedCount: number;
  skipped: IndexNowSkippedUrl[];
  remaining: number;
  /** Set when nothing could be sent. */
  refused: { reason: "no_key" | "no_verified_host" } | null;
};

export async function previewSubmission(
  actor: Actor,
  projectCuid: string,
  input: SubmitInput,
  deps: Pick<IndexNowDeps, "now"> = defaultDeps,
): Promise<SubmitPreview> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const row = await keyRepo.findByProjectId(project.id);
  const hosts = row ? hostsFor(project.rootUrl, row) : [];
  const { candidates, remaining } = await expand(
    project,
    input,
    deps.now(),
    row ? verifiedHosts(hosts) : projectHosts(project.rootUrl),
  );
  if (candidates.length === 0 && remaining === 0) {
    throw new ServiceError(400, "No URLs to submit");
  }

  if (!row) {
    return emptyPreview("no_key", remaining);
  }
  const verified = new Set(verifiedHosts(hosts));
  if (verified.size === 0) return emptyPreview("no_verified_host", remaining);

  const known = new Set(hosts.map((state) => state.host));
  const skipped: IndexNowSkippedUrl[] = [];
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const normalized = normalizeIndexNowUrl(candidate.url);
    if (!normalized.ok) {
      skipped.push({ url: candidate.url, reason: "invalid_url" });
      continue;
    }
    if (seen.has(normalized.url)) continue;
    seen.add(normalized.url);
    if (!known.has(normalized.host)) {
      skipped.push({ url: normalized.url, reason: "foreign_host" });
    } else if (!verified.has(normalized.host)) {
      skipped.push({ url: normalized.url, reason: "host_not_verified" });
    } else {
      counts.set(normalized.host, (counts.get(normalized.host) ?? 0) + 1);
    }
  }

  return {
    hosts: [...counts].map(([host, urlCount]) => ({ host, urlCount })),
    wouldSend: [...counts.values()].reduce((sum, count) => sum + count, 0),
    skippedCount: skipped.length,
    skipped: skipped.slice(0, INDEXNOW_MAX_STORED_SKIPPED),
    remaining,
    refused: null,
  };
}

function emptyPreview(
  reason: "no_key" | "no_verified_host",
  remaining: number,
): SubmitPreview {
  return {
    hosts: [],
    wouldSend: 0,
    skippedCount: 0,
    skipped: [],
    remaining,
    refused: { reason },
  };
}

/**
 * Tells the search engines about URLs of one project. The key and the hosts
 * come from the project's own row; the input never names either.
 */
export async function submitUrls(
  actor: Actor,
  projectCuid: string,
  input: SubmitInput,
  deps: IndexNowDeps = defaultDeps,
): Promise<SubmitResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const row = await requireKey(project);

  // A stale host is checked first, so a key file that is gone is not used and
  // sitemap URLs are only taken from hosts that can be sent to.
  const hosts = await recheckStaleHosts(project, row, deps);
  if (verifiedHosts(hosts).length === 0) refuse409(hosts);
  const { candidates, remaining } = await expand(
    project,
    input,
    deps.now(),
    verifiedHosts(hosts),
  );
  if (candidates.length === 0) {
    throw new ServiceError(400, "No URLs to submit");
  }

  const result = await dispatchCandidates(
    project,
    row,
    hosts,
    candidates,
    {
      source: input.source,
      requestedBy: isSystemContext(actor) ? null : actor,
    },
    deps,
  );
  return { ...result, remaining };
}

/** A fresh key: 32 lower-case hex characters. */
export function generateKey(): string {
  return randomBytes(16).toString("hex");
}
