/**
 * The main keyword and optional place of each page (RANKH-84). Only confirmed
 * targets are stored; a suggestion is derived on every read from what the
 * project already knows about the page.
 */
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as pageTargetRepo from "#server/repositories/page-target.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { loadBrandSpec } from "#server/services/gsc/brand";
import { requireProjectAccess } from "#server/services/projects/access";
import { subtractDaysIso } from "#server/utils/date-window";
import { classifyBrand } from "~~/shared/utils/brand-match";
import {
  MAX_TARGET_KEYWORD_LENGTH,
  MAX_TARGET_PLACE_LENGTH,
  type PageTargetFilter,
  type PageTargetList,
  type PageTargetState,
  type PageTargetSuggestion,
  type PageTargetValue,
} from "~~/shared/utils/page-target";

const SEARCH_WINDOW_DAYS = 90;
/** Queries read per page, so that one brand-heavy page still finds another. */
const QUERIES_PER_PAGE = 10;
export const PAGE_TARGETS_PAGE_SIZE = 50;

export type PageTargetListInput = {
  filter?: PageTargetFilter;
  search?: string;
  page?: number;
};

export async function listPageTargets(
  actor: Actor,
  projectCuid: string,
  input: PageTargetListInput = {},
): Promise<PageTargetList> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const search = input.search?.trim() ?? "";
  const pattern = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
  const page = Math.max(1, Math.trunc(input.page ?? 1));
  const filter = input.filter ?? "all";

  const [rows, counts] = await Promise.all([
    pageTargetRepo.listPagesWithTargets({
      projectId: project.id,
      filter,
      pattern,
      limit: PAGE_TARGETS_PAGE_SIZE,
      offset: (page - 1) * PAGE_TARGETS_PAGE_SIZE,
    }),
    pageTargetRepo.countTargetablePages(project.id, pattern),
  ]);

  const suggestions = await suggestTargets(
    project.id,
    rows.filter((row) => row.keyword === null),
  );
  const matching = {
    all: counts.total,
    set: counts.withTarget,
    unset: counts.total - counts.withTarget,
  }[filter];

  return {
    pages: rows.map((row) => ({
      pageId: row.cuid,
      url: row.url,
      title: row.title,
      target:
        row.keyword === null
          ? null
          : { keyword: row.keyword, place: row.place },
      suggestion: suggestions.get(row.pageId) ?? null,
    })),
    counts,
    page,
    pageSize: PAGE_TARGETS_PAGE_SIZE,
    matching,
  };
}

/**
 * What the project already knows about a page's topic, best source first: a
 * tracked keyword assigned to it, the search query bringing it the most
 * visitors, an assigned search query. Brand searches are never suggested.
 */
export async function suggestTargets(
  projectId: number,
  pages: { pageId: number; url: string }[],
): Promise<Map<number, PageTargetSuggestion>> {
  const suggestions = new Map<number, PageTargetSuggestion>();
  if (pages.length === 0) return suggestions;

  const pageIds = pages.map((page) => page.pageId);
  const properties = await gscPropertyRepo.findByProjectIds([projectId]);
  const [{ spec }, tracked, searched, assigned] = await Promise.all([
    loadBrandSpec(projectId),
    trackedKeywordRepo.listByTargetPageIds(projectId, pageIds),
    gscDailyQueryRepo.topQueriesPerPageUrl({
      propertyIds: properties.map((property) => property.id),
      startDate: subtractDaysIso(
        new Date().toISOString().slice(0, 10),
        SEARCH_WINDOW_DAYS,
      ),
      pageUrls: pages.map((page) => page.url),
      perPage: QUERIES_PER_PAGE,
    }),
    keywordQueryRepo.listByTargetPageIds(projectId, pageIds),
  ]);

  const generic = (term: string) => classifyBrand(term, spec) === "non_brand";
  /* One pass each: this runs over every page of an audit. */
  const firstGeneric = <K, R>(
    rows: R[],
    key: (row: R) => K,
    term: (row: R) => string,
  ) => {
    const found = new Map<K, R>();
    for (const row of rows) {
      if (!found.has(key(row)) && generic(term(row))) found.set(key(row), row);
    }
    return found;
  };
  const byTracked = firstGeneric(
    tracked,
    (row) => row.pageId,
    (row) => row.keyword,
  );
  const bySearch = firstGeneric(
    searched,
    (row) => row.pageUrl,
    (row) => row.query,
  );
  const byAssigned = firstGeneric(
    assigned,
    (row) => row.pageId,
    (row) => row.query,
  );

  for (const page of pages) {
    const fromTracked = byTracked.get(page.pageId);
    const fromSearch = bySearch.get(page.url);
    const fromAssigned = byAssigned.get(page.pageId);
    if (fromTracked) {
      suggestions.set(page.pageId, {
        keyword: fromTracked.keyword,
        source: "tracked",
      });
    } else if (fromSearch) {
      suggestions.set(page.pageId, {
        keyword: fromSearch.query,
        source: "search",
        clicks: fromSearch.clicks,
        impressions: fromSearch.impressions,
      });
    } else if (fromAssigned) {
      suggestions.set(page.pageId, {
        keyword: fromAssigned.query,
        source: "assigned",
      });
    }
  }

  return suggestions;
}

/** One page's confirmed target, or what would be proposed for it. */
export async function getPageTarget(
  actor: Actor,
  projectCuid: string,
  pageCuid: string,
): Promise<PageTargetState> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const page = await requirePage(project.id, pageCuid);
  const [row] = await pageTargetRepo.findByPageIds([page.id]);
  if (row) {
    return {
      target: { keyword: row.keyword, place: row.place },
      suggestion: null,
    };
  }
  const suggestions = await suggestTargets(project.id, [
    { pageId: page.id, url: page.url },
  ]);
  return { target: null, suggestion: suggestions.get(page.id) ?? null };
}

const collapse = (value: string) => value.trim().replace(/\s+/g, " ");

async function requirePage(projectId: number, pageCuid: string) {
  const page = await pageRepo.findByProjectAndCuid(projectId, pageCuid);
  if (!page) throw new ServiceError(404, "Page not found");
  return page;
}

export async function savePageTarget(
  actor: Actor,
  projectCuid: string,
  pageCuid: string,
  input: { keyword: string; place?: string | null },
): Promise<PageTargetValue> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const page = await requirePage(project.id, pageCuid);

  const keyword = collapse(input.keyword);
  const place = collapse(input.place ?? "") || null;
  if (!keyword) throw new ServiceError(400, "The keyword must not be empty");
  if (keyword.length > MAX_TARGET_KEYWORD_LENGTH) {
    throw new ServiceError(
      400,
      `The keyword is longer than ${MAX_TARGET_KEYWORD_LENGTH} characters`,
    );
  }
  if (place && place.length > MAX_TARGET_PLACE_LENGTH) {
    throw new ServiceError(
      400,
      `The place is longer than ${MAX_TARGET_PLACE_LENGTH} characters`,
    );
  }

  await pageTargetRepo.upsert({
    projectId: project.id,
    pageId: page.id,
    keyword,
    place,
  });
  return { keyword, place };
}

export async function removePageTarget(
  actor: Actor,
  projectCuid: string,
  pageCuid: string,
): Promise<void> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const page = await requirePage(project.id, pageCuid);
  await pageTargetRepo.deleteByPageId(project.id, page.id);
}
