/*
 * The logic of the header search: what is listed without a request, how the
 * request for keywords and pages stands, and what the dialog says about it.
 */
import { shallowRef } from "vue";
import type { NavEntry, NavItem } from "../composables/useAppNav";
import type { SectionState } from "./section-state";
import { PROJECT_SEARCH_MIN_LENGTH } from "../../shared/types/project-search";

export const SEARCH_DEBOUNCE_MS = 250;

export type SearchTarget = { label: string; to: string };

/** The sidebar as a flat list; a group's items carry the group's name. */
export function navTargets(
  entries: readonly NavEntry[],
  extra: ReadonlyArray<NavItem | null> = [],
): SearchTarget[] {
  return [
    ...entries.flatMap((entry) =>
      entry.kind === "link"
        ? [{ label: entry.label, to: entry.to }]
        : entry.items.map((item) => ({
            label: `${entry.title} › ${item.label}`,
            to: item.to,
          })),
    ),
    ...extra.flatMap((item) =>
      item ? [{ label: item.label, to: item.to }] : [],
    ),
  ];
}

/** Case-insensitive "contains" over any of the texts; "" matches all. */
export function matchesSearch(query: string, ...texts: string[]) {
  const needle = query.trim().toLocaleLowerCase();
  return texts.some((text) => text.toLocaleLowerCase().includes(needle));
}

/** Whether a term is long enough to ask for keywords and pages. */
export const isRemoteTerm = (query: string) =>
  query.trim().length >= PROJECT_SEARCH_MIN_LENGTH;

export type RemoteSearchState<T> =
  | { status: "idle" | "pending" | "failed"; data: null }
  | { status: "ready"; data: T };

/**
 * One debounced request per term. From the keystroke on, the state belongs to
 * the new term: older results are dropped and a late answer is ignored.
 */
export function createRemoteSearch<T>(
  fetcher: (term: string) => Promise<T>,
  delay = SEARCH_DEBOUNCE_MS,
) {
  const state = shallowRef<RemoteSearchState<T>>({
    status: "idle",
    data: null,
  });
  let sequence = 0;
  let asked = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  function search(query: string) {
    const term = isRemoteTerm(query) ? query.trim() : "";
    /* A trailing space is the same term; a failed one may be asked again. */
    if (term && term === asked && state.value.status !== "failed") return;

    asked = term;
    const current = ++sequence;
    clearTimeout(timer);

    if (!term) {
      state.value = { status: "idle", data: null };
      return;
    }

    state.value = { status: "pending", data: null };
    timer = setTimeout(async () => {
      try {
        const data = await fetcher(term);
        if (current === sequence) state.value = { status: "ready", data };
      } catch {
        if (current === sequence)
          state.value = { status: "failed", data: null };
      }
    }, delay);
  }

  return { state, search, reset: () => search("") };
}

export type SearchNotice =
  | "minLength"
  | "searching"
  | "failed"
  | "propertiesLoading"
  | "propertiesFailed"
  | "noResults";

/**
 * What the dialog says besides its entries. "No results" is only said after
 * everything that was asked has answered and nothing local matches either.
 */
export function searchNotice(options: {
  inProject: boolean;
  query: string;
  /** Entries listed without a request. */
  localCount: number;
  remote: { status: RemoteSearchState<unknown>["status"]; count: number };
  /** Only read outside a property. */
  properties: SectionState;
}): SearchNotice | null {
  const { inProject, query, localCount, remote, properties } = options;

  if (!inProject) {
    if (properties !== "ready") {
      return properties === "failed" ? "propertiesFailed" : "propertiesLoading";
    }
    return query.trim() && localCount === 0 ? "noResults" : null;
  }

  if (!isRemoteTerm(query)) return "minLength";
  if (remote.status === "failed") return "failed";
  if (remote.status !== "ready") return "searching";
  return remote.count + localCount === 0 ? "noResults" : null;
}

/** The option `step` places on, over all groups, wrapping at both ends. */
export function moveActive(
  keys: readonly string[],
  active: string | null,
  step: 1 | -1,
) {
  if (keys.length === 0) return null;
  const from = Math.max(0, keys.indexOf(active ?? keys[0]!));
  return keys[(from + step + keys.length) % keys.length]!;
}

/**
 * The first option of the section `step` places from the active one, wrapping.
 * `sections` holds the option keys of each section that has any.
 */
export function moveSection(
  sections: ReadonlyArray<readonly string[]>,
  active: string | null,
  step: 1 | -1,
) {
  if (sections.length === 0) return null;
  const from = Math.max(
    0,
    sections.findIndex((keys) => active !== null && keys.includes(active)),
  );
  return sections[(from + step + sections.length) % sections.length]![0]!;
}
