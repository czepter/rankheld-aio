/*
 * How a block of a section overview stands. Loading, failed, empty and "no
 * comparison" have to look different, so "empty" is decided only inside
 * "ready": a request that failed or is still running may never read as
 * "there is nothing".
 */

import type { KpiChart } from "./rh-types";

export type SectionState = "failed" | "loading" | "ready";

export type SectionStatus = "idle" | "pending" | "success" | "error";

/** Failed wins over everything, also over data left from an earlier answer. */
export function sectionState(
  status: SectionStatus,
  data: unknown,
): SectionState {
  if (status === "error") return "failed";
  if (status === "idle" || status === "pending") return "loading";
  return data === null || data === undefined ? "loading" : "ready";
}

/** A value derived from several requests: failed if any failed. */
export function combineStates(...states: SectionState[]): SectionState {
  if (states.includes("failed")) return "failed";
  return states.includes("loading") ? "loading" : "ready";
}

export const SECTION_LOADING = "Lädt …";
export const SECTION_FAILED = "Konnte nicht geladen werden.";

/**
 * What a block says instead of its content while it is not ready. With `t` in
 * the page's language; without it, it is German.
 */
export const stateText = (
  state: Exclude<SectionState, "ready">,
  t?: (key: string) => string,
) => {
  if (t) return t(state === "failed" ? "common.loadFailed" : "common.loading");
  return state === "failed" ? SECTION_FAILED : SECTION_LOADING;
};

/** One cell of a KPI strip, ready for `RhKpi` and what sits below it. */
export type SectionKpi = KpiChart & {
  key: string;
  label: string;
  value: string;
  unit?: string;
  change: string | null;
  tone: "better" | "worse" | "neutral";
  note?: string;
  info?: string;
  infoLabel?: string;
};

/**
 * A KPI without a number: it keeps its label and says why, and has no unit,
 * change, meter or sparkline.
 */
export const blankKpi = (
  key: string,
  label: string,
  note?: string,
  info?: string,
): SectionKpi => ({
  key,
  label,
  value: "—",
  change: null,
  tone: "neutral",
  note,
  info,
});
