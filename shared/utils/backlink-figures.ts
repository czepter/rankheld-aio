import type { ResearchScope } from "./research-target";

/**
 * The figures of the backlink overview (RANKH-54) and which of them follow the
 * spam switch. One catalogue for the server, the UI and MCP.
 *
 * The switch hides links with a spam score of `BACKLINK_SPAM_THRESHOLD` or more
 * (the score runs from 0 to 100) and is sent to the provider as a filter on
 * the summary request.
 *
 * UNVERIFIED: the provider's page says `backlinks_filters` narrows "the initial
 * backlinks used for aggregated metrics" but not which figures that changes.
 * The split below (four counted figures follow the switch, the others are
 * asked from the same answer) is the story's proposal (RANKH-54, step 0). One
 * live call has to confirm it before release, so no text may state that a
 * figure always covers all links. The split lives only here, so a correction
 * is one edit.
 */

/** Links with this spam score or more are hidden unless the switch is on `all`. The score runs from 0 to 100. */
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
  /** Assumed to change with the spam switch (UNVERIFIED, see the top of the file). */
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

/** Why a figure is missing. `not_returned`: the provider sent no value for it. */
export type BacklinkUnavailableReason = "not_returned" | "no_data";

/**
 * What each scope offers (RANKH-54). The provider knows three kinds of target:
 * a domain, a subdomain and a single page. A folder is not one of them (asked
 * for as an address it answers with the figures of one page), so the services
 * refuse `folder` with `scope_not_supported` before any call. `history`:
 * whether the monthly growth exists for the scope.
 */
export const BACKLINK_SCOPE_RULES = {
  supported: {
    subdomains: true,
    domain: true,
    folder: false,
    url: true,
  } as Record<ResearchScope, boolean>,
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

/** Whether the services accept the scope at all. */
export function scopeIsSupported(scope: ResearchScope): boolean {
  return BACKLINK_SCOPE_RULES.supported[scope];
}

/**
 * The figures of an answer as a record with an entry for every key: `null`
 * with a reason when the provider sent none. `null` is "not known", never 0.
 */
export function figuresOf(
  values: Partial<Record<BacklinkFigureKey, number | null>>,
  hasData: boolean,
): {
  figures: Record<BacklinkFigureKey, number | null>;
  unavailable: { key: BacklinkFigureKey; reason: BacklinkUnavailableReason }[];
} {
  const figures = {} as Record<BacklinkFigureKey, number | null>;
  const unavailable: {
    key: BacklinkFigureKey;
    reason: BacklinkUnavailableReason;
  }[] = [];
  for (const key of BACKLINK_FIGURE_KEYS) {
    const value = hasData ? (values[key] ?? null) : null;
    figures[key] = value;
    if (value === null) {
      unavailable.push({ key, reason: hasData ? "not_returned" : "no_data" });
    }
  }
  return { figures, unavailable };
}
