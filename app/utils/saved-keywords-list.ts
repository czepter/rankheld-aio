/*
 * The saved list's state lives in the URL, under the names of the list API, so
 * a filtered view can be linked and reloaded.
 */
import { parseRange } from "./research-keywords";
import type { SavedKeywordSortKey } from "~~/shared/types/saved-keywords";
import {
  isSavedKeywordSortKey,
  SAVED_KEYWORD_PAGE_SIZES,
} from "~~/shared/utils/saved-keywords";

export type SavedListState = {
  q: string;
  include: string;
  exclude: string;
  /** "min:max", as the range selects carry it. */
  volume: string;
  cpc: string;
  difficulty: string;
  location: string;
  /** A tag id, "none" for keywords without a tag, "" for all. */
  tag: string;
  sort: SavedKeywordSortKey;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
};

export const DEFAULT_PAGE_SIZE = SAVED_KEYWORD_PAGE_SIZES[0];

export const emptyListState = (): SavedListState => ({
  q: "",
  include: "",
  exclude: "",
  volume: "",
  cpc: "",
  difficulty: "",
  location: "",
  tag: "",
  sort: "created",
  dir: "desc",
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
});

type Query = Record<string, unknown>;

const text = (query: Query, key: string): string => {
  const value = query[key];
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first : "";
};

const range = (query: Query, name: string) => {
  const min = text(query, `${name}Min`);
  const max = text(query, `${name}Max`);
  return min || max ? `${min}:${max}` : "";
};

export function readListState(query: Query): SavedListState {
  const base = emptyListState();
  const sort = text(query, "sort");
  const page = Number(text(query, "page"));
  const pageSize = Number(text(query, "pageSize"));
  return {
    q: text(query, "q"),
    include: text(query, "include"),
    exclude: text(query, "exclude"),
    volume: range(query, "volume"),
    cpc: range(query, "cpc"),
    difficulty: range(query, "difficulty"),
    location: text(query, "location"),
    tag: text(query, "untagged") ? "none" : text(query, "tag"),
    sort: isSavedKeywordSortKey(sort) ? sort : base.sort,
    dir: text(query, "dir") === "asc" ? "asc" : "desc",
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: (SAVED_KEYWORD_PAGE_SIZES as readonly number[]).includes(pageSize)
      ? pageSize
      : base.pageSize,
  };
}

/** The filter part, as the list, the export and the URL carry it. */
export function filterQuery(state: SavedListState): Record<string, string> {
  const query: Record<string, string> = {};
  for (const key of ["q", "include", "exclude", "location"] as const) {
    const value = state[key].trim();
    if (value) query[key] = value;
  }
  for (const name of ["volume", "cpc", "difficulty"] as const) {
    const { min, max } = parseRange(state[name]);
    if (min !== undefined) query[`${name}Min`] = String(min);
    if (max !== undefined) query[`${name}Max`] = String(max);
  }
  if (state.tag === "none") query.untagged = "1";
  else if (state.tag) query.tag = state.tag;
  return query;
}

export function listQuery(state: SavedListState): Record<string, string> {
  const base = emptyListState();
  return {
    ...filterQuery(state),
    ...(state.sort === base.sort && state.dir === base.dir
      ? {}
      : { sort: state.sort, dir: state.dir }),
    ...(state.page > 1 ? { page: String(state.page) } : {}),
    ...(state.pageSize === base.pageSize
      ? {}
      : { pageSize: String(state.pageSize) }),
  };
}

export const isFiltered = (state: SavedListState) =>
  Object.keys(filterQuery(state)).length > 0;
