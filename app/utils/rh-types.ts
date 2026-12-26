/* Shapes of the rh components that plain TypeScript modules build, too; named
   types of a .vue file are invisible to `tsc`. */
import type { DeltaTone } from "~~/shared/utils/rh-delta";

/** What can sit below a KPI number; `RhKpiChart` draws one of them. */
export type KpiChart = {
  /** One entry per day of the axis, for a sparkline. */
  spark?: Array<number | null>;
  /** Average position: 1 belongs on top. */
  sparkInverted?: boolean;
  /** Percent for a meter; null or absent draws none. */
  meter?: number | null;
  /** Small bars, oldest first; one bar is marked. */
  bars?: Array<{ value: number; current: boolean; label?: string }>;
};

export type RhKpiItem = KpiChart & {
  key: string;
  label: string;
  value: string;
  unit?: string;
  change?: string | null;
  tone?: DeltaTone;
  /** A neutral second line below the change. */
  note?: string;
  /** The chart metric this tile selects; without one the tile is static. */
  metric?: string;
  /** Accessible name of the pick button where "im Diagramm zeigen" is wrong. */
  selectLabel?: string;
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
  /** A visible line under the value, for what touch has no hover for. */
  note?: string;
  muted?: boolean;
};

export type RhChipTone = "neutral" | "ok" | "warn" | "bad" | "blue";
