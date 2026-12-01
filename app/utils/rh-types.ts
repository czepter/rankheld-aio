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
