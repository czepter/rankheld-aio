import {
  SAVED_KEYWORD_SORT_KEYS,
  type SavedKeywordListQuery,
  type SavedKeywordSortKey,
} from "../types/saved-keywords";

/** Most keywords one save, import or bulk request carries. */
export const MAX_SAVED_KEYWORDS_PER_REQUEST = 2000;
/** Most data rows and bytes of one import. */
export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 1024 * 1024;
/** A keyword over this many characters is invalid. */
export const MAX_SAVED_KEYWORD_LENGTH = 200;
/** Terms in `include` and `exclude`; a 21st is a 400. */
export const MAX_FILTER_TERMS = 20;
export const SAVED_KEYWORD_PAGE_SIZES = [50, 100, 250] as const;
export const DEFAULT_SAVED_KEYWORD_PAGE_SIZE = 50;
/** Rows an export reads: more than the limit can ever be. */
export const MAX_EXPORT_ROWS = 50_000;

export const DEFAULT_MAX_SAVED_KEYWORDS_PER_PROJECT = 25_000;

/** Tags (RANKH-47): name length, tags per keyword and per project, colours. */
export const MAX_TAG_NAME_LENGTH = 64;
export const MAX_TAGS_PER_KEYWORD = 20;
export const MAX_TAGS_PER_PROJECT = 200;
export const TAG_COLOR_COUNT = 8;

/** Metrics younger than this are not fetched again. */
export const METRICS_FRESH_HOURS = 24;

export function isSavedKeywordSortKey(
  value: unknown,
): value is SavedKeywordSortKey {
  return (
    typeof value === "string" &&
    (SAVED_KEYWORD_SORT_KEYS as readonly string[]).includes(value)
  );
}

export type ParsedListQuery =
  | { ok: true; query: SavedKeywordListQuery }
  | { ok: false; message: string };

type RawQuery = Record<string, unknown>;

function asArray(value: unknown): unknown[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function parseTerms(value: unknown, name: string): string[] | string {
  const raw = asArray(value).join(",");
  const terms = raw
    .split(",")
    .map((term) => term.trim())
    .filter((term) => term !== "");
  if (terms.length > MAX_FILTER_TERMS) {
    return `At most ${MAX_FILTER_TERMS} terms in ${name}`;
  }
  return terms;
}

function parseNumber(value: unknown, name: string): number | undefined | string {
  if (value === undefined || value === "") return undefined;
  const text = Array.isArray(value) ? value[0] : value;
  const number = typeof text === "number" ? text : Number(text);
  if (!Number.isFinite(number)) return `${name} must be a number`;
  return number;
}

function parseIntegers(value: unknown, name: string): number[] | string {
  const numbers: number[] = [];
  for (const item of asArray(value)) {
    for (const part of String(item).split(",")) {
      if (part.trim() === "") continue;
      const number = Number(part);
      if (!Number.isInteger(number) || number <= 0) {
        return `${name} must be a list of ids`;
      }
      numbers.push(number);
    }
  }
  return numbers;
}

/**
 * Reads the query string of the saved list (and of its export) into a typed
 * query. Names follow the tracked list of RANKH-48. Anything invalid is a 400
 * for the adapter: unknown sort key, page size other than 50, 100 or 250, a
 * 21st include or exclude term.
 */
export function parseSavedKeywordListQuery(raw: RawQuery): ParsedListQuery {
  const query: SavedKeywordListQuery = {};

  const q = asArray(raw.q)[0];
  if (typeof q === "string" && q.trim() !== "") {
    if (q.length > 200) return { ok: false, message: "q is too long" };
    query.q = q.trim();
  }

  for (const name of ["include", "exclude"] as const) {
    const terms = parseTerms(raw[name], name);
    if (typeof terms === "string") return { ok: false, message: terms };
    if (terms.length > 0) query[name] = terms;
  }

  for (const name of [
    "volumeMin",
    "volumeMax",
    "cpcMin",
    "cpcMax",
    "difficultyMin",
    "difficultyMax",
  ] as const) {
    const value = parseNumber(raw[name], name);
    if (typeof value === "string") return { ok: false, message: value };
    if (value !== undefined) query[name] = value;
  }

  for (const name of ["tag", "location"] as const) {
    const key = raw[name] !== undefined ? name : `${name}[]`;
    const ids = parseIntegers(raw[key], name);
    if (typeof ids === "string") return { ok: false, message: ids };
    if (ids.length > 0) query[name] = ids;
  }

  const sort = asArray(raw.sort)[0];
  if (sort !== undefined && sort !== "") {
    if (!isSavedKeywordSortKey(sort)) {
      return { ok: false, message: "Unknown sort key" };
    }
    query.sort = sort;
  }
  const dir = asArray(raw.dir)[0];
  if (dir !== undefined && dir !== "") {
    if (dir !== "asc" && dir !== "desc") {
      return { ok: false, message: "dir is asc or desc" };
    }
    query.dir = dir;
  }

  const page = parseNumber(raw.page, "page");
  if (typeof page === "string") return { ok: false, message: page };
  if (page !== undefined) {
    if (!Number.isInteger(page) || page < 1) {
      return { ok: false, message: "page starts at 1" };
    }
    query.page = page;
  }
  const pageSize = parseNumber(raw.pageSize, "pageSize");
  if (typeof pageSize === "string") return { ok: false, message: pageSize };
  if (pageSize !== undefined) {
    if (!(SAVED_KEYWORD_PAGE_SIZES as readonly number[]).includes(pageSize)) {
      return { ok: false, message: "pageSize is 50, 100 or 250" };
    }
    query.pageSize = pageSize;
  }

  return { ok: true, query };
}
