export type TableCellValue = string | number | null | string[];

type ParsedSortValue =
  | {
      type: "number";
      value: number;
    }
  | {
      type: "date";
      value: number;
    }
  | {
      type: "string";
      value: string;
    };

const germanMonthNumbers = new Map<string, number>([
  ["jan", 0],
  ["januar", 0],
  ["feb", 1],
  ["februar", 1],
  ["mar", 2],
  ["mär", 2],
  ["maerz", 2],
  ["märz", 2],
  ["apr", 3],
  ["april", 3],
  ["mai", 4],
  ["jun", 5],
  ["juni", 5],
  ["jul", 6],
  ["juli", 6],
  ["aug", 7],
  ["august", 7],
  ["sep", 8],
  ["sept", 8],
  ["september", 8],
  ["okt", 9],
  ["oktober", 9],
  ["nov", 10],
  ["november", 10],
  ["dez", 11],
  ["dezember", 11],
] as const);

const parseGermanDateLabel = (value: string) => {
  const match = value.trim().match(/^(\d{1,2})\.\s+([\p{L}.]+)\s+(\d{4})$/u);

  if (!match) {
    return null;
  }

  const [, dayValue, monthValue, yearValue] = match;

  if (!dayValue || !monthValue || !yearValue) {
    return null;
  }

  const day = Number(dayValue);
  const monthLabel = monthValue
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/ä/g, "ae");
  const month = germanMonthNumbers.get(monthLabel);
  const year = Number(yearValue);

  if (month === undefined) {
    return null;
  }

  const date = new Date(Date.UTC(year, month, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date.getTime();
};

const parseSortValue = (
  value: TableCellValue | null | undefined,
): ParsedSortValue => {
  if (typeof value === "number") {
    return { type: "number", value };
  }

  if (value === undefined || value === null) {
    return { type: "string", value: "" };
  }

  if (Array.isArray(value)) {
    return { type: "string", value: value.join(", ") };
  }

  const dateValue = parseGermanDateLabel(value);

  if (dateValue !== null) {
    return { type: "date", value: dateValue };
  }

  const normalized = value
    .trim()
    .replace(/\s+/g, "")
    .replace(/%/g, "")
    .replace(/[↑↓↗↘]/g, "")
    .replace(/−/g, "-");

  if (normalized.includes(",")) {
    const germanNumber = normalized.replace(/\./g, "").replace(",", ".");
    const asNumber = Number(germanNumber);

    if (!Number.isNaN(asNumber)) {
      return { type: "number", value: asNumber };
    }
  } else {
    const germanNumber = normalized.replace(/\./g, "");
    const asNumber = Number(germanNumber);

    if (!Number.isNaN(asNumber)) {
      return { type: "number", value: asNumber };
    }
  }

  return { type: "string", value };
};

export const compareTableCellValues = (
  left: TableCellValue | null | undefined,
  right: TableCellValue | null | undefined,
) => {
  if (left === right) {
    return 0;
  }

  if (left === undefined || left === null) {
    return -1;
  }

  if (right === undefined || right === null) {
    return 1;
  }

  const parsedLeft = parseSortValue(left);
  const parsedRight = parseSortValue(right);

  if (
    (parsedLeft.type === "number" && parsedRight.type === "number") ||
    (parsedLeft.type === "date" && parsedRight.type === "date")
  ) {
    return parsedLeft.value - parsedRight.value;
  }

  return String(parsedLeft.value).localeCompare(
    String(parsedRight.value),
    "de-DE",
    {
      numeric: true,
      sensitivity: "base",
    },
  );
};
