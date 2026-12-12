import type { ResearchScope } from "./research-target";

/**
 * The figures of the backlink overview (RANKH-54) and which of them follow the
 * spam switch. One catalogue for the server, the UI and MCP.
 *
 * The switch hides links with a spam score of `BACKLINK_SPAM_THRESHOLD` or more
 * and is sent to the provider as a filter, so the four counted figures change
 * with it. Rank, the two spam scores and the broken pages are asked from the
 * same answer and always describe all links.
 *
 * UNVERIFIED: the provider's page says `backlinks_filters` narrows "the initial
 * backlinks used for aggregated metrics" but not which figures that changes,
 * and not whether the spam score runs from 0 to 100. The split below is the
 * story's proposal (RANKH-54, step 0); one live call has to confirm it before
 * release. The split lives only here, so a correction is one edit.
 */

/** Links with this spam score or more are hidden unless the switch is on `all`. UNVERIFIED scale (0 to 100 assumed). */
export const BACKLINK_SPAM_THRESHOLD = 40;

export const BACKLINK_FIGURE_KEYS = [
  "backlinks",
  "referringDomains",
  "referringPages",
  "brokenBacklinks",
  "brokenPages",
  "rank",
  "backlinksSpamScore",
  "targetSpamScore",
] as const;
export type BacklinkFigureKey = (typeof BACKLINK_FIGURE_KEYS)[number];

export type BacklinkFigureDefinition = {
  key: BacklinkFigureKey;
  /** i18n key under `research.backlinks.figures.*`. */
  labelKey: string;
  /** The figure changes with the spam switch (and is one of the counted figures). */
  respectsSpamSwitch: boolean;
};

export const BACKLINK_FIGURES: readonly BacklinkFigureDefinition[] = [
  {
    key: "backlinks",
    labelKey: "research.backlinks.figures.backlinks",
    respectsSpamSwitch: true,
  },
  {
    key: "referringDomains",
    labelKey: "research.backlinks.figures.referringDomains",
    respectsSpamSwitch: true,
  },
  {
    key: "referringPages",
    labelKey: "research.backlinks.figures.referringPages",
    respectsSpamSwitch: true,
  },
  {
    key: "brokenBacklinks",
    labelKey: "research.backlinks.figures.brokenBacklinks",
    respectsSpamSwitch: true,
  },
  {
    key: "brokenPages",
    labelKey: "research.backlinks.figures.brokenPages",
    respectsSpamSwitch: false,
  },
  {
    key: "rank",
    labelKey: "research.backlinks.figures.rank",
    respectsSpamSwitch: false,
  },
  {
    key: "backlinksSpamScore",
    labelKey: "research.backlinks.figures.backlinksSpamScore",
    respectsSpamSwitch: false,
  },
  {
    key: "targetSpamScore",
    labelKey: "research.backlinks.figures.targetSpamScore",
    respectsSpamSwitch: false,
  },
];

export function figureDefinition(
  key: BacklinkFigureKey,
): BacklinkFigureDefinition {
  return BACKLINK_FIGURES.find((figure) => figure.key === key)!;
}

/** The four figures that are counts of links and pages: all a folder gets. */
export const BACKLINK_COUNTED_FIGURE_KEYS: readonly BacklinkFigureKey[] =
  BACKLINK_FIGURES.filter((figure) => figure.respectsSpamSwitch).map(
    (figure) => figure.key,
  );

/** Why a figure is missing. `not_returned`: the provider sent no value for it. */
export type BacklinkUnavailableReason =
  "folder_counted_only" | "not_returned" | "no_data";

/**
 * What each scope shows (RANKH-54, "Limits by scope"). `history`: whether the
 * growth charts exist for it. A scope not listed with a figure has it removed
 * with the reason `folder_counted_only`.
 *
 * UNVERIFIED: the provider documents domains, subdomains and absolute page
 * addresses as targets and says nothing about folders. A folder is sent as the
 * address of its path and read as the four counted figures only; if the live
 * check shows the provider cannot do it, set `folderTargets` to false and the
 * services refuse the scope with `scope_not_supported` before any call.
 */
export const BACKLINK_SCOPE_RULES = {
  folderTargets: true,
  figures: {
    subdomains: BACKLINK_FIGURE_KEYS,
    domain: BACKLINK_FIGURE_KEYS,
    folder: BACKLINK_COUNTED_FIGURE_KEYS,
    url: BACKLINK_FIGURE_KEYS,
  } as Record<ResearchScope, readonly BacklinkFigureKey[]>,
  history: {
    subdomains: true,
    domain: true,
    folder: false,
    url: false,
  } as Record<ResearchScope, boolean>,
} as const;

export function scopeHasHistory(scope: ResearchScope): boolean {
  return BACKLINK_SCOPE_RULES.history[scope];
}

export function scopeFigureKeys(
  scope: ResearchScope,
): readonly BacklinkFigureKey[] {
  return BACKLINK_SCOPE_RULES.figures[scope];
}

/** Whether the services accept the scope at all (see `folderTargets`). */
export function scopeIsSupported(scope: ResearchScope): boolean {
  return scope !== "folder" || BACKLINK_SCOPE_RULES.folderTargets;
}

/**
 * The figures of an answer as a record with an entry for every key: the keys
 * the scope shows keep their value (`null` when the provider sent none), the
 * others are `null` with a reason. `null` is "not known", never 0.
 */
export function figuresForScope(
  scope: ResearchScope,
  values: Partial<Record<BacklinkFigureKey, number | null>>,
  hasData: boolean,
): {
  figures: Record<BacklinkFigureKey, number | null>;
  unavailable: { key: BacklinkFigureKey; reason: BacklinkUnavailableReason }[];
} {
  const shown = new Set<BacklinkFigureKey>(scopeFigureKeys(scope));
  const figures = {} as Record<BacklinkFigureKey, number | null>;
  const unavailable: {
    key: BacklinkFigureKey;
    reason: BacklinkUnavailableReason;
  }[] = [];
  for (const key of BACKLINK_FIGURE_KEYS) {
    if (!shown.has(key)) {
      figures[key] = null;
      unavailable.push({ key, reason: "folder_counted_only" });
      continue;
    }
    const value = hasData ? (values[key] ?? null) : null;
    figures[key] = value;
    if (value === null) {
      unavailable.push({ key, reason: hasData ? "not_returned" : "no_data" });
    }
  }
  return { figures, unavailable };
}
