/* The state of the page picker: which own page, which rivals, what may start. */
import type {
  ComparisonCandidatesDto,
  PageComparisonListItemDto,
} from "~~/shared/types/page-comparison";
import { createPageComparisonBodySchema } from "~~/shared/utils/page-comparison-input";
import {
  normalizeComparisonUrl,
  sameUrl,
} from "~~/shared/utils/page-comparison-url";

export type PickerSelection = {
  ownUrl: string | null;
  /** In the order they were chosen. */
  rivalUrls: string[];
};

/** `ownUrl: null` leaves the own page to the server's suggestion, minus `avoidOwnUrl`. */
export type PickerInitial = {
  ownUrl: string | null;
  rivalUrls: string[];
  avoidOwnUrl?: string;
};

/** Preselected: the stored choice, else the server's suggestion. */
export function initialSelection(
  candidates: Pick<ComparisonCandidatesDto, "own" | "serp" | "maxRivals">,
  initial?: PickerInitial,
): PickerSelection {
  const max = candidates.maxRivals;
  if (initial && initial.ownUrl !== null) {
    return {
      ownUrl: initial.ownUrl,
      rivalUrls: initial.rivalUrls.slice(0, max),
    };
  }
  const avoid = initial?.avoidOwnUrl;
  const ownUrl =
    [
      candidates.own.defaultUrl,
      ...candidates.own.options.map((o) => o.url),
    ].find(
      (url): url is string =>
        typeof url === "string" && !(avoid && sameUrl(url, avoid)),
    ) ?? null;
  if (initial) {
    return { ownUrl, rivalUrls: initial.rivalUrls.slice(0, max) };
  }
  return {
    ownUrl,
    rivalUrls: candidates.serp
      .filter((row) => row.preselected && !row.own)
      .map((row) => row.url)
      .slice(0, max),
  };
}

/** The rivals that are not rows of the SERP list: typed in, or from an earlier run. */
export function customRivals(
  candidates: Pick<ComparisonCandidatesDto, "serp">,
  selection: PickerSelection,
): string[] {
  return selection.rivalUrls.filter(
    (url) => !candidates.serp.some((row) => sameUrl(row.url, url)),
  );
}

export const isSelected = (selection: PickerSelection, url: string) =>
  selection.rivalUrls.some((chosen) => sameUrl(chosen, url));

/** Checks or unchecks a rival; a third one is not taken. */
export function toggleRival(
  selection: PickerSelection,
  url: string,
  max: number,
): PickerSelection {
  if (isSelected(selection, url)) {
    return {
      ...selection,
      rivalUrls: selection.rivalUrls.filter((chosen) => !sameUrl(chosen, url)),
    };
  }
  if (selection.rivalUrls.length >= max) return selection;
  return { ...selection, rivalUrls: [...selection.rivalUrls, url] };
}

export type CustomUrlResult =
  | { ok: true; url: string }
  | { ok: false; error: "invalid" | "duplicate" | "full" };

/** An address typed in: valid, and not yet the own page or a chosen rival. */
export function validateCustomUrl(
  input: string,
  selection: PickerSelection,
  max = 2,
): CustomUrlResult {
  const parsed = createPageComparisonBodySchema.shape.ownUrl.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const url = normalizeComparisonUrl(parsed.data);
  if (url === null) return { ok: false, error: "invalid" };
  if (
    (selection.ownUrl !== null && sameUrl(selection.ownUrl, url)) ||
    isSelected(selection, url)
  ) {
    return { ok: false, error: "duplicate" };
  }
  if (selection.rivalUrls.length >= max) return { ok: false, error: "full" };
  return { ok: true, url };
}

export function buildStartBody(selection: PickerSelection): {
  ownUrl: string;
  rivalUrls: string[];
} | null {
  if (selection.ownUrl === null || selection.rivalUrls.length === 0) {
    return null;
  }
  return { ownUrl: selection.ownUrl, rivalUrls: [...selection.rivalUrls] };
}

export type StartDisabledReason =
  "noOwn" | "noRival" | "running" | "pending" | "dailyCap" | "queueBusy";

export function startDisabledReason(input: {
  selection: PickerSelection;
  candidates: Pick<
    ComparisonCandidatesDto,
    "dailyCap" | "queueBusy" | "running"
  >;
  pending: boolean;
}): StartDisabledReason | null {
  if (input.pending) return "pending";
  if (input.selection.ownUrl === null) return "noOwn";
  if (input.selection.rivalUrls.length === 0) return "noRival";
  if (input.candidates.running) return "running";
  if (input.candidates.dailyCap.used >= input.candidates.dailyCap.max) {
    return "dailyCap";
  }
  if (input.candidates.queueBusy) return "queueBusy";
  return null;
}

/** Where "Neu analysieren" and "Seiten ändern" start from: the urls of an analysis. */
export function initialOfListItem(
  item: Pick<PageComparisonListItemDto, "pages">,
): PickerInitial | null {
  const own = item.pages.find((page) => page.slot === 0);
  const rivals = item.pages.filter((page) => page.slot !== 0);
  return own
    ? { ownUrl: own.url, rivalUrls: rivals.map((page) => page.url) }
    : null;
}
