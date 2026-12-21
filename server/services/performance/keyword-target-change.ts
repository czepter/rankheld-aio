/**
 * Changing the target page of a keyword, named by either of the two kinds of
 * keyword (Search Console query, tracked SERP keyword) and either of two page
 * references (cuid, address). `checkKeywordTargetChange` only reads, so a
 * client can be refused before it is asked to confirm;
 * `applyKeywordTargetChange` runs the same checks and then writes.
 */
import { safeFetch } from "#server/infra/outbound/safe-fetch";
import * as targetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ServiceError } from "#server/services/errors";
import {
  findKeywordQuery,
  setKeywordQueryTargetPageForUser,
} from "#server/services/performance/target-pages";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { updateTrackedKeyword } from "#server/services/serp/writes";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

export const TARGET_PAGE_REFUSED_CODE = "target_page_refused";

export type TargetPageRefusal =
  | "keyword_input"
  | "page_input"
  | "unknown_query"
  | "unknown_tracked_keyword"
  | "synthetic_query"
  | "unknown_page"
  | "address_as_cuid"
  | "invalid_url"
  | "foreign_domain"
  | "redirect"
  | "error_status"
  | "unreachable";

const NOT_FOUND: readonly TargetPageRefusal[] = [
  "unknown_query",
  "unknown_tracked_keyword",
  "unknown_page",
  "address_as_cuid",
];

/**
 * `value` is only ever text the caller sent itself, and never an id, so a
 * foreign object and one that does not exist get the same answer.
 */
export function refuseTargetPage(
  reason: TargetPageRefusal,
  facts: { value?: string; status?: number } = {},
): ServiceError {
  return new ServiceError(
    NOT_FOUND.includes(reason) ? 404 : 400,
    `Target page refused: ${reason}`,
    { code: TARGET_PAGE_REFUSED_CODE, reason, ...facts },
  );
}

export type KeywordTargetChange = {
  userId: string;
  projectCuid: string;
  keywordQueryCuidOrText?: string;
  trackedKeywordCuid?: string;
  targetPageCuid?: string;
  targetPageUrl?: string;
};

type CheckedPage =
  { known: true; cuid: string; url: string } | { known: false; url: string };

async function checkKeyword(projectId: number, change: KeywordTargetChange) {
  const { keywordQueryCuidOrText, trackedKeywordCuid } = change;
  if (!keywordQueryCuidOrText === !trackedKeywordCuid) {
    throw refuseTargetPage("keyword_input");
  }

  if (trackedKeywordCuid) {
    const tracked = await trackedKeywordRepo.findByProjectAndCuid(
      projectId,
      trackedKeywordCuid,
    );
    if (!tracked) throw refuseTargetPage("unknown_tracked_keyword");
    return;
  }

  const query = await findKeywordQuery(projectId, keywordQueryCuidOrText!);
  if (!query) throw refuseTargetPage("unknown_query");
  if (query.normalizedQuery === UNASSIGNED_KEYWORD_NORMALIZED_QUERY) {
    throw refuseTargetPage("synthetic_query");
  }
}

function parseAddress(value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw refuseTargetPage("invalid_url", { value });
  }
  url.hash = "";
  return url;
}

function isOnDomain(url: URL, rootUrl: string): boolean {
  const domain = projectDomain(rootUrl);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return host === domain || host.endsWith(`.${domain}`);
}

/** A page is only added when its own address answers, not one it leads to. */
async function requireReachable(url: string, value: string) {
  const answer = await safeFetch(url, {
    maxRedirects: 0,
    readBody: () => false,
  });
  const status = answer.finalStatus;
  if (status === null) throw refuseTargetPage("unreachable", { value });
  if (status >= 300 && status <= 399) {
    throw refuseTargetPage("redirect", { value, status });
  }
  if (status < 200 || status > 299) {
    throw refuseTargetPage("error_status", { value, status });
  }
}

async function checkPage(
  project: { id: number; rootUrl: string },
  change: KeywordTargetChange,
): Promise<CheckedPage> {
  const { targetPageCuid, targetPageUrl } = change;
  if (!targetPageCuid === !targetPageUrl) throw refuseTargetPage("page_input");

  if (targetPageCuid) {
    const page = await targetPageRepo.findTargetPageByProjectAndCuid(
      project.id,
      targetPageCuid,
    );
    if (page) return { known: true, cuid: page.cuid, url: page.url };
    if (targetPageCuid.includes("://")) {
      throw refuseTargetPage("address_as_cuid", { value: targetPageCuid });
    }
    throw refuseTargetPage("unknown_page");
  }

  const value = targetPageUrl!;
  const url = parseAddress(value);
  // As sent first: stored addresses are not all in the parser's spelling.
  const existing =
    (await pageRepo.findByProjectAndUrl(project.id, value)) ??
    (await pageRepo.findByProjectAndUrl(project.id, url.href));
  if (existing) return { known: true, cuid: existing.cuid, url: existing.url };

  if (!isOnDomain(url, project.rootUrl)) {
    throw refuseTargetPage("foreign_domain", { value });
  }
  await requireReachable(url.href, value);
  return { known: false, url: url.href };
}

export async function checkKeywordTargetChange(change: KeywordTargetChange) {
  const project = await requireProjectAccess(
    change.userId,
    change.projectCuid,
    "project.read",
  );
  await checkKeyword(project.id, change);
  const page = await checkPage(project, change);
  return { project, page };
}

async function addPage(projectId: number, url: string) {
  const today = new Date().toISOString().slice(0, 10);
  await pageRepo.insertPageIfAbsent({
    projectId,
    url,
    firstSeenDate: today,
    lastSeenDate: today,
  });
  const page = await pageRepo.findByProjectAndUrl(projectId, url);
  if (!page) throw new ServiceError(500, "Failed to add the target page");
  return page;
}

export async function applyKeywordTargetChange(change: KeywordTargetChange) {
  const { project, page } = await checkKeywordTargetChange(change);
  const { cuid, url } = page.known ? page : await addPage(project.id, page.url);

  if (!change.trackedKeywordCuid) {
    return setKeywordQueryTargetPageForUser(
      change.userId,
      change.projectCuid,
      change.keywordQueryCuidOrText!,
      cuid,
    );
  }

  const result = await updateTrackedKeyword(
    project.id,
    change.trackedKeywordCuid,
    { targetPageId: cuid },
  );
  if (!result.ok) {
    throw new ServiceError(500, `Failed to update keyword: ${result.reason}`);
  }
  return {
    trackedKeyword: { id: change.trackedKeywordCuid },
    targetPage: { id: cuid, url },
  };
}
