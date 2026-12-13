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

/** Largest id a request may carry: the smallest id column is a 32-bit integer. */
export const MAX_ID = 2_147_483_647;
/** Most pages a list can be asked for (the offset stays in range). */
export const MAX_PAGE = 100_000;
/** Bounds of the filtered metric columns (integer, small integer, real). */
const VOLUME_RANGE = [-MAX_ID - 1, MAX_ID] as const;
const DIFFICULTY_RANGE = [-32768, 32767] as const;
const CPC_RANGE = [-1e9, 1e9] as const;

export function isValidId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_ID;
}

/**
 * Text the database cannot store or no keyword contains: control characters
 * (NUL included) and lone surrogates. A keyword, tag name or filter term with
 * one is refused (400), an import row with one is `invalid`.
 */
export function hasUnsafeText(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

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
  if (terms.some((term) => term.length > 200 || hasUnsafeText(term))) {
    return `${name} holds an invalid term`;
  }
  return terms;
}

function parseNumber(
  value: unknown,
  name: string,
  range?: { integer: boolean; min: number; max: number },
): number | undefined | string {
  if (value === undefined || value === "") return undefined;
  const text = Array.isArray(value) ? value[0] : value;
  const number = typeof text === "number" ? text : Number(text);
  if (!Number.isFinite(number)) return `${name} must be a number`;
  if (range) {
    if (range.integer && !Number.isInteger(number)) {
      return `${name} must be a whole number`;
    }
    if (number < range.min || number > range.max) return `${name} is out of range`;
  }
  return number;
}

function parseIntegers(value: unknown, name: string): number[] | string {
  const numbers: number[] = [];
  for (const item of asArray(value)) {
    for (const part of String(item).split(",")) {
      if (part.trim() === "") continue;
      const number = Number(part);
      if (!isValidId(number)) {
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
    if (hasUnsafeText(q)) return { ok: false, message: "q holds invalid characters" };
    query.q = q.trim();
  }

  for (const name of ["include", "exclude"] as const) {
    const terms = parseTerms(raw[name], name);
    if (typeof terms === "string") return { ok: false, message: terms };
    if (terms.length > 0) query[name] = terms;
  }

  const ranges = [
    ["volumeMin", { integer: true, min: VOLUME_RANGE[0], max: VOLUME_RANGE[1] }],
    ["volumeMax", { integer: true, min: VOLUME_RANGE[0], max: VOLUME_RANGE[1] }],
    ["cpcMin", { integer: false, min: CPC_RANGE[0], max: CPC_RANGE[1] }],
    ["cpcMax", { integer: false, min: CPC_RANGE[0], max: CPC_RANGE[1] }],
    ["difficultyMin", { integer: true, min: DIFFICULTY_RANGE[0], max: DIFFICULTY_RANGE[1] }],
    ["difficultyMax", { integer: true, min: DIFFICULTY_RANGE[0], max: DIFFICULTY_RANGE[1] }],
  ] as const;
  for (const [name, range] of ranges) {
    const value = parseNumber(raw[name], name, range);
    if (typeof value === "string") return { ok: false, message: value };
    if (value !== undefined) query[name] = value;
  }

  for (const name of ["tag", "location"] as const) {
    const key = raw[name] !== undefined ? name : `${name}[]`;
    const ids = parseIntegers(raw[key], name);
    if (typeof ids === "string") return { ok: false, message: ids };
    if (ids.length > 0) query[name] = ids;
  }

  const untagged = asArray(raw.untagged)[0];
  if (untagged === "1" || untagged === "true" || untagged === true) {
    query.untagged = true;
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
    if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
      return { ok: false, message: `page is a whole number from 1 to ${MAX_PAGE}` };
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
