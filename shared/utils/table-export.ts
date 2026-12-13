/** One serializer for every table that can be exported or copied. */

export type ExportCellType =
  "text" | "integer" | "decimal" | "percent" | "date" | "datetime" | "url";

export type ExportValue = string | number | Date | null | undefined;

export type ExportColumn<Row> = {
  key: string;
  /** i18n key of the column's heading. */
  headerKey: string;
  type: ExportCellType;
  value: (row: Row) => ExportValue;
};

export type ExportTable<Row> = {
  key: string;
  columns: ExportColumn<Row>[];
};

/** What a spreadsheet would take for the start of a formula, full-width signs and leading zero-width characters included. */
const FORMULA_START =
  /^(?:\u200B|\u200C|\u200D|\u2060|\uFEFF)*[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;

function formatCell(value: ExportValue, type: ExportCellType): string {
  // Missing stays empty: it is not zero.
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    const iso = value.toISOString();
    return type === "date" ? iso.slice(0, 10) : iso;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (type === "date") return value.slice(0, 10);
  // Numbers never carry the apostrophe; text from a website might need it.
  return (type === "text" || type === "url") && FORMULA_START.test(value)
    ? `'${value}`
    : value;
}

function cells<Row>(
  columns: ExportColumn<Row>[],
  rows: Row[],
  header: (headerKey: string) => string,
): string[][] {
  return [
    columns.map((column) => formatCell(header(column.headerKey), "text")),
    ...rows.map((row) =>
      columns.map((column) => formatCell(column.value(row), column.type)),
    ),
  ];
}

const quoted = (cell: string) =>
  /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;

/** UTF-8 with a byte order mark, comma separated, CRLF (RFC 4180). */
export function serializeCsv<Row>(
  columns: ExportColumn<Row>[],
  rows: Row[],
  header: (headerKey: string) => string,
): string {
  return `\uFEFF${cells(columns, rows, header)
    .map((line) => line.map(quoted).join(","))
    .join("\r\n")}\r\n`;
}

/** For pasting into a spreadsheet: tabs, and none inside a cell. */
export function serializeTsv<Row>(
  columns: ExportColumn<Row>[],
  rows: Row[],
  header: (headerKey: string) => string,
): string {
  return cells(columns, rows, header)
    .map((line) =>
      line.map((cell) => cell.replace(/\r\n|[\t\r\n]/g, " ")).join("\t"),
    )
    .join("\n");
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `<project>-<table>-<date>.csv`, or with both ends of a range. */
export function exportFileName(
  projectName: string,
  tableKey: string,
  from: string,
  to: string | null,
  extension: string,
): string {
  const dates = to && to !== from ? `${from}-${to}` : from;
  return `${slug(projectName) || "project"}-${tableKey}-${dates}.${extension}`;
}
