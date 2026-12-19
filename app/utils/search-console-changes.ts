/* The rows of "Größte Veränderungen": clicks against the comparison window. */
import type {
  GscChangeRow,
  GscChangesResponse,
} from "~~/shared/types/gsc-brand";
import {
  classifyBrand,
  type BrandMatchSpec,
} from "~~/shared/utils/brand-match";
import { localeTag } from "~~/shared/utils/locale-tag";
import { displayProjectRelativeUrl } from "./prototype-format";

export type ChangeTag = "new" | "dropped" | "brand";

export type ChangeListRow = {
  key: string;
  id: string | null;
  name: string;
  tags: ChangeTag[];
  clicks: [string, string];
  position: [string, string];
  /** Signed click difference. */
  value: string;
  /** Width of the bar, against the largest change of both lists. */
  pct: number;
};

export function changeRows(
  rows: readonly GscChangeRow[],
  options: {
    dimension: GscChangesResponse["dimension"];
    largest: number;
    domain: string;
    /** Null while no brand term or rule exists: then nothing is tagged. */
    brandSpec: BrandMatchSpec | null;
    locale?: string;
  },
): ChangeListRow[] {
  const { dimension, largest, domain, brandSpec } = options;
  const tag = localeTag(options.locale ?? "de");
  const count = (value: number) => value.toLocaleString(tag);
  const position = (value: number | null) =>
    value === null
      ? "–"
      : value.toLocaleString(tag, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        });
  return rows.map((row) => {
    const tags: ChangeTag[] = [];
    if (row.state !== "existing") tags.push(row.state);
    if (
      dimension === "query" &&
      brandSpec &&
      classifyBrand(row.key, brandSpec) === "brand"
    ) {
      tags.push("brand");
    }
    return {
      key: row.key,
      id: row.id,
      name:
        dimension === "page"
          ? displayProjectRelativeUrl(row.key, domain)
          : row.key,
      tags,
      clicks: [count(row.clicksBefore), count(row.clicksNow)],
      position: [position(row.positionBefore), position(row.positionNow)],
      value: `${row.difference > 0 ? "+" : "−"}${count(Math.abs(row.difference))}`,
      /* A small change stays visible. */
      pct:
        largest > 0
          ? Math.max(4, (Math.abs(row.difference) / largest) * 100)
          : 0,
    };
  });
}

export const largestChange = (rows: readonly GscChangeRow[]) =>
  rows.reduce((max, row) => Math.max(max, Math.abs(row.difference)), 0);
