/* The view of the domain research page: tab, sort, filters and paging, as the
   URL keeps it and as the routes take it. */
import {
  DOMAIN_KEYWORD_SORT_KEYS,
  DOMAIN_PAGE_SIZES,
  DOMAIN_PAGE_SORT_KEYS,
  type DomainPageSize,
  type DomainSearchView,
  type NumberRange,
  type SortDirection,
} from "../../shared/types/domain-research";
import type { ResearchScope } from "../../shared/utils/research-target";
import { rangeOf, termsOf } from "./research-ui";

export type DomainTab = "keywords" | "pages";

export type DomainFilters = {
  include: string[];
  exclude: string[];
  rank?: NumberRange;
  volume?: NumberRange;
  difficulty?: NumberRange;
  traffic?: NumberRange;
  cpc?: NumberRange;
  keywordCount?: NumberRange;
};

export type DomainView = {
  tab: DomainTab;
  sort: { key: string; dir: SortDirection };
  filters: DomainFilters;
  search: string;
  page: number;
  pageSize: DomainPageSize;
};

export type DomainSearch = {
  target: string;
  scope: ResearchScope;
  locationCode: number;
  languageCode: string;
};

const RANGES = {
  rank: "rank",
  volume: "vol",
  difficulty: "diff",
  traffic: "traffic",
  cpc: "cpc",
  keywordCount: "kw",
} as const;

export const noFilters = (): DomainFilters => ({ include: [], exclude: [] });

export function defaultView(
  tab: DomainTab = "keywords",
  pageSize: DomainPageSize = 100,
): DomainView {
  return {
    tab,
    sort: { key: "traffic", dir: "desc" },
    filters: noFilters(),
    search: "",
    page: 1,
    pageSize,
  };
}

const sizeOf = (value: unknown): DomainPageSize =>
  DOMAIN_PAGE_SIZES.find((size) => size === Number(value)) ?? 100;

const sortKeyOf = (tab: DomainTab, key: unknown) => {
  const keys: readonly string[] =
    tab === "pages" ? DOMAIN_PAGE_SORT_KEYS : DOMAIN_KEYWORD_SORT_KEYS;
  return typeof key === "string" && keys.includes(key) ? key : "traffic";
};

export function viewFromQuery(query: Record<string, unknown>): DomainView {
  const tab = query.tab === "pages" ? "pages" : "keywords";
  const filters = noFilters();
  filters.include = termsOf(query.include);
  filters.exclude = termsOf(query.exclude);
  for (const [name, param] of Object.entries(RANGES)) {
    const range = rangeOf(query[`${param}_min`], query[`${param}_max`]);
    if (range) filters[name as keyof typeof RANGES] = range;
  }
  return {
    tab,
    sort: {
      key: sortKeyOf(tab, query.sort),
      dir: query.dir === "asc" ? "asc" : "desc",
    },
    filters,
    search: typeof query.q === "string" ? query.q : "",
    page: Math.max(1, Math.trunc(Number(query.page)) || 1),
    pageSize: sizeOf(query.size),
  };
}

export function queryFromView(search: DomainSearch, view: DomainView) {
  const query: Record<string, string> = {
    target: search.target,
    scope: search.scope,
    loc: String(search.locationCode),
    lang: search.languageCode,
    tab: view.tab,
    sort: view.sort.key,
    dir: view.sort.dir,
    page: String(view.page),
    size: String(view.pageSize),
  };
  if (view.search) query.q = view.search;
  if (view.filters.include.length) {
    query.include = view.filters.include.join(",");
  }
  if (view.filters.exclude.length) {
    query.exclude = view.filters.exclude.join(",");
  }
  for (const [name, param] of Object.entries(RANGES)) {
    const range = view.filters[name as keyof typeof RANGES];
    if (range?.min !== undefined) query[`${param}_min`] = String(range.min);
    if (range?.max !== undefined) query[`${param}_max`] = String(range.max);
  }
  return query;
}

/** The filters of one table; the routes refuse the other table's keys. */
export function filtersFor(tab: DomainTab, filters: DomainFilters) {
  const names =
    tab === "pages"
      ? (["traffic", "keywordCount"] as const)
      : (["rank", "volume", "difficulty", "traffic", "cpc"] as const);
  const out: Record<string, unknown> = {};
  for (const name of names) {
    if (filters[name]) out[name] = filters[name];
  }
  if (tab === "keywords") {
    if (filters.include.length) out.include = filters.include;
    if (filters.exclude.length) out.exclude = filters.exclude;
  }
  return out;
}

/** The body of `keywords`, `pages` and their estimate and reopen. */
export function tableBody(search: DomainSearch, view: DomainView) {
  return {
    ...search,
    sort: view.sort,
    filters: filtersFor(view.tab, view.filters),
    ...(view.search && { search: view.search }),
    page: view.page,
    pageSize: view.pageSize,
  };
}

/** The view a history entry was last shown with. */
export function viewFromParams(view: DomainSearchView | undefined): DomainView {
  const tab = view?.tab === "pages" ? "pages" : "keywords";
  const base = defaultView(tab, sizeOf(view?.pageSize));
  return {
    ...base,
    sort: view?.sort ?? base.sort,
    filters: { ...noFilters(), ...(view?.filters as Partial<DomainFilters>) },
    search: view?.search ?? "",
  };
}
