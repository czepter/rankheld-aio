/* The row model every section of the comparison fills: a label and one cell per
   page. The section builders only return rows; the components draw them. */

export type CellTone = { best: boolean; bad: boolean };
export type CellKind = "text" | "yesno" | "light" | "bar" | "chips";
export type LightColor = "g" | "y" | "r";

export type Cell = {
  slot: number;
  kind: CellKind;
  text?: string;
  /** A small muted line under a text cell ("42 Zeichen" under a title). */
  sub?: string;
  yes?: boolean;
  light?: LightColor | null;
  /** Width of the bar, 0 to 100. */
  pct?: number;
  chips?: string[];
  tone: CellTone;
  /** Nothing to show: the page was not read or the figure does not exist. */
  na: boolean;
};

export type CompareRow = {
  key: string;
  label: string;
  sub?: string;
  cells: Cell[];
  rowKind?: "txt" | "bar" | "span";
};

export const NO_TONE: CellTone = { best: false, bad: false };

export const naCell = (slot: number): Cell => ({
  slot,
  kind: "text",
  text: "–",
  tone: NO_TONE,
  na: true,
});

export const textCell = (
  slot: number,
  text: string,
  tone: CellTone = NO_TONE,
): Cell => ({ slot, kind: "text", text, tone, na: false });

/** A tick or a cross; `text` is the word beside it ("genau", "ja", "keine"). */
export const yesNoCell = (
  slot: number,
  yes: boolean,
  text?: string,
  tone: CellTone = NO_TONE,
): Cell => ({ slot, kind: "yesno", yes, text, tone, na: false });

export const lightCell = (
  slot: number,
  light: LightColor | null,
  text: string,
  tone: CellTone = NO_TONE,
): Cell => ({ slot, kind: "light", light, text, tone, na: false });

export const barCell = (
  slot: number,
  text: string,
  pct: number,
  tone: CellTone = NO_TONE,
): Cell => ({ slot, kind: "bar", text, pct, tone, na: false });

export const chipsCell = (slot: number, chips: string[]): Cell => ({
  slot,
  kind: "chips",
  chips,
  tone: NO_TONE,
  na: false,
});
