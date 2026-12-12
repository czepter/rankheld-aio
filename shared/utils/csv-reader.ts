/**
 * The one CSV reader (RANKH-47, reused by RANKH-50). Pure: no framework, no
 * I/O. Imports are parsed on the server so the web UI and an MCP tool share
 * this implementation.
 *
 * Reads UTF-8 with or without a byte order mark, comma, semicolon or tab as
 * delimiter (detected from the first rows) and RFC 4180 quoting: a quoted cell
 * may hold the delimiter, line breaks and doubled quotes.
 */

export type CsvDelimiter = "," | ";" | "\t";

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Rows looked at when the delimiter is chosen. */
const SAMPLE_ROWS = 20;

/**
 * Picks the delimiter whose reading is consistent: every non-blank sampled row
 * has the same number of cells, and at least two. Of those, tab beats
 * semicolon beats comma, so `hotel jena;1,20` is two cells split at the
 * semicolon and `Keyword;Volumen` with `hotel, jena;10` is read with `;`
 * (the comma gives rows of different widths). Text that no delimiter splits
 * consistently into several cells, such as one keyword per line, is read with
 * a delimiter that does not occur in it, so a line stays whole; when every
 * delimiter occurs unevenly, the most frequent one wins (ties: tab, semicolon,
 * comma). Quoted sections do not count.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const order: CsvDelimiter[] = ["\t", ";", ","];
  const widths = new Map<CsvDelimiter, number[]>();
  for (const delimiter of order) {
    widths.set(
      delimiter,
      parseCsv(text, delimiter)
        .filter((row) => !isBlankRow(row))
        .slice(0, SAMPLE_ROWS)
        .map((row) => row.length),
    );
  }
  const consistent = (delimiter: CsvDelimiter) => {
    const list = widths.get(delimiter)!;
    return list.length > 0 && list.every((width) => width === list[0]);
  };
  for (const delimiter of order) {
    if (consistent(delimiter) && widths.get(delimiter)![0]! >= 2) return delimiter;
  }
  const whole = order.filter((delimiter) => consistent(delimiter));
  if (whole.length > 0) return whole.includes(",") ? "," : whole[0]!;
  let best: CsvDelimiter = ",";
  let bestCells = 0;
  for (const delimiter of order) {
    const cells = widths.get(delimiter)!.reduce((sum, width) => sum + width, 0);
    if (cells > bestCells) {
      best = delimiter;
      bestCells = cells;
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
