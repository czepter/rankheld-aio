/* Shapes of the rh components that plain TypeScript modules build, too; named
   types of a .vue file are invisible to `tsc`. */
import type { DeltaTone } from "./rh-delta";

export type RhKpiItem = {
  key: string;
  label: string;
  value: string;
  unit?: string;
  change?: string | null;
  tone?: DeltaTone;
  /** A neutral second line below the change. */
  note?: string;
  /** A small bar chart under the number, oldest first; one bar is marked. */
  bars?: Array<{ value: number; current: boolean; label?: string }>;
};

export type RhFact = {
  key: string;
  label: string;
  value: string;
  /** Links the value. */
  to?: string;
  /** Links the label. */
  labelTo?: string;
  /** Hover text, for a shortened value or an addition. */
  title?: string;
  muted?: boolean;
};

export type RhChipTone = "neutral" | "ok" | "warn" | "bad" | "blue";
