import type {
  ImportCounts,
  ImportRow,
  ImportRowReason,
  ImportRowStatus,
} from "../types/saved-keywords";
import { isKeywordHeaderCell, readCsv, stripBom } from "./csv-reader";
import {
  hasUnsafeText,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  MAX_SAVED_KEYWORD_LENGTH,
} from "./saved-keywords";
import { normalizeSerpKeyword } from "./serp-keyword-normalize";

export type ImportFormat = "lines" | "csv";

export type ImportCell = { row: number; keyword: string };

export type ParsedImport =
  | { ok: true; cells: ImportCell[]; headerSkipped: boolean }
  | { ok: false; code: "import_too_large" | "too_many_rows" };

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Reads the pasted or uploaded text into keyword cells. `lines`: one keyword
 * per line, the whole line. `csv`: the first column of a comma, semicolon or
 * tab separated text (quotes as in RFC 4180). A first row naming the column
 * (`keyword`, `suchbegriff`, `query`) is a header and is skipped. A blank row
 * in between stays, so it is reported as invalid; blank rows at the end are
 * dropped. Row numbers count the data rows, from 1.
 */
export function parseImportText(text: string, format: ImportFormat): ParsedImport {
  if (byteLength(text) > MAX_IMPORT_BYTES) return { ok: false, code: "import_too_large" };

  let firstColumn: string[];
  if (format === "csv") {
    firstColumn = readCsv(text).rows.map((row) => row[0] ?? "");
  } else {
    const lines = stripBom(text).split(/\r\n|\n|\r/);
    while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
    firstColumn = lines;
  }

  let headerSkipped = false;
  if (firstColumn.length > 0 && isKeywordHeaderCell(firstColumn[0])) {
    firstColumn = firstColumn.slice(1);
    headerSkipped = true;
  }
  if (firstColumn.length > MAX_IMPORT_ROWS) return { ok: false, code: "too_many_rows" };

  return {
    ok: true,
    headerSkipped,
    cells: firstColumn.map((keyword, index) => ({ row: index + 1, keyword: keyword.trim() })),
  };
}

export type ClassifiedImport = {
  counts: ImportCounts;
  /** Every row that is not `new`, in input order. */
  rows: ImportRow[];
  /** The rows that are new, in input order, deduplicated. */
  fresh: { row: number; keyword: string; normalizedKeyword: string }[];
  /** Rows that exist already in the market (they still receive the import's tag). */
  existing: { row: number; keyword: string; normalizedKeyword: string }[];
};

/**
 * Classifies every cell: empty, over-long or with control characters → `invalid`; a keyword that
 * normalises to one seen earlier in the input → `duplicate`; one that is saved
 * already in the market → `existing`; otherwise `new` while capacity remains,
 * then `over_limit`. Pure: the caller looks up `isSaved` once for the batch.
 */
export function classifyImport(
  cells: readonly ImportCell[],
  isSaved: (normalizedKeyword: string) => boolean,
  remaining: number,
): ClassifiedImport {
  const counts: ImportCounts = { new: 0, existing: 0, duplicate: 0, invalid: 0, over_limit: 0 };
  const rows: ImportRow[] = [];
  const fresh: ClassifiedImport["fresh"] = [];
  const existing: ClassifiedImport["existing"] = [];
  const seen = new Set<string>();
  let capacity = Math.max(0, remaining);

  const mark = (
    cell: ImportCell,
    status: ImportRowStatus,
    reason: ImportRowReason | null,
  ) => {
    counts[status] += 1;
    if (status !== "new") rows.push({ row: cell.row, keyword: cell.keyword, status, reason });
  };

  for (const cell of cells) {
    if (hasUnsafeText(cell.keyword)) {
      mark(cell, "invalid", "invalid_characters");
      continue;
    }
    const normalizedKeyword = normalizeSerpKeyword(cell.keyword);
    if (normalizedKeyword === "") {
      mark(cell, "invalid", "empty");
      continue;
    }
    if (cell.keyword.length > MAX_SAVED_KEYWORD_LENGTH) {
      mark(cell, "invalid", "too_long");
      continue;
    }
    if (seen.has(normalizedKeyword)) {
      mark(cell, "duplicate", "repeated_in_input");
      continue;
    }
    seen.add(normalizedKeyword);
    if (isSaved(normalizedKeyword)) {
      existing.push({ row: cell.row, keyword: cell.keyword, normalizedKeyword });
      mark(cell, "existing", "already_saved");
      continue;
    }
    if (capacity <= 0) {
      mark(cell, "over_limit", "over_limit");
      continue;
    }
    capacity -= 1;
    fresh.push({ row: cell.row, keyword: cell.keyword, normalizedKeyword });
    mark(cell, "new", null);
  }
  return { counts, rows, fresh, existing };
}
