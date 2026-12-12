/**
 * The one CSV reader (RANKH-47, reused by RANKH-50). Pure: no framework, no
 * I/O. Imports are parsed on the server so the web UI and an MCP tool share
 * this implementation.
 *
 * Reads UTF-8 with or without a byte order mark, comma, semicolon or tab as
 * delimiter (detected from the first lines) and RFC 4180 quoting: a quoted cell
 * may hold the delimiter, line breaks and doubled quotes.
 */

export type CsvDelimiter = "," | ";" | "\t";

const DELIMITERS: readonly CsvDelimiter[] = [",", ";", "\t"];

/** How many non-empty lines the delimiter detection looks at. */
const DETECTION_LINES = 5;

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * The delimiter that splits the first lines into the most cells. Quoted
 * sections do not count. Ties and text without any delimiter: comma.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const counts = new Map<CsvDelimiter, number>(
    DELIMITERS.map((delimiter) => [delimiter, 0]),
  );
  let inQuotes = false;
  let lines = 0;
  let lineHasContent = false;
  for (let i = 0; i < text.length && lines < DETECTION_LINES; i += 1) {
    const char = text[i]!;
    if (char === '"') {
      inQuotes = !inQuotes;
      lineHasContent = true;
    } else if (!inQuotes && (char === "\n" || char === "\r")) {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      if (lineHasContent) lines += 1;
      lineHasContent = false;
    } else {
      if (!inQuotes && (DELIMITERS as readonly string[]).includes(char)) {
        counts.set(char as CsvDelimiter, (counts.get(char as CsvDelimiter) ?? 0) + 1);
      }
      if (char !== " ") lineHasContent = true;
    }
  }
  let best: CsvDelimiter = ",";
  let bestCount = counts.get(",") ?? 0;
  for (const delimiter of [";", "\t"] as const) {
    const count = counts.get(delimiter) ?? 0;
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Splits text into rows of cells. A line break inside quotes stays in the cell;
 * `\r\n`, `\n` and `\r` end a row. A blank line is a row with one empty cell
 * (an importer reports it as invalid); only the line break that ends the text
 * adds no row. Cells are returned as written, without trimming.
 */
export function parseCsv(text: string, delimiter: CsvDelimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  /** Whether the current row has seen anything since the last line break. */
  let pending = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === "") {
      inQuotes = true;
      pending = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
      pending = true;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      pending = false;
    } else {
      cell += char;
      pending = true;
    }
  }
  if (pending) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export type CsvRead = {
  delimiter: CsvDelimiter;
  rows: string[][];
};

function isBlankRow(row: readonly string[]): boolean {
  return row.every((cell) => cell.trim() === "");
}

/**
 * BOM stripped, delimiter detected, rows parsed. Blank lines at the end are
 * dropped (a pasted text usually ends with one); blank lines in between stay.
 */
export function readCsv(input: string): CsvRead {
  const text = stripBom(input);
  const delimiter = detectDelimiter(text);
  const rows = parseCsv(text, delimiter);
  while (rows.length > 0 && isBlankRow(rows[rows.length - 1]!)) rows.pop();
  return { delimiter, rows };
}

/**
 * Names a first cell may carry to mark the row as a header, lower case. The
 * same detection serves the tracked import (RANKH-47) and the saved import
 * (RANKH-50).
 */
export const KEYWORD_HEADER_NAMES: readonly string[] = [
  "keyword",
  "suchbegriff",
  "query",
];

export function isKeywordHeaderCell(cell: string | undefined): boolean {
  if (cell === undefined) return false;
  return KEYWORD_HEADER_NAMES.includes(cell.trim().toLowerCase());
}
