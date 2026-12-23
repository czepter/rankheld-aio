/**
 * Setup checklist of a project (spec 2026-11-10-project-setup-checklist).
 *
 * Shared by the server (derives the steps from database facts) and the client
 * (renders them), so the step order, the required set and the link targets
 * live in exactly one place. Everything here is pure.
 */

export const SETUP_STEP_KEYS = [
  "gscConnected",
  "gscFirstData",
  "serpKeyword",
  "pagesDiscovered",
  "firstAnnotation",
] as const;

export type SetupStepKey = (typeof SETUP_STEP_KEYS)[number];

export type SetupStepState = "done" | "running" | "attention" | "todo";

/** Qualifier that selects an alternative hint or action for a step. */
export type SetupStepDetail = "reauth" | "syncError" | "noSitemap" | null;

/**
 * Only the two Search Console steps are required: SERP tracking costs money
 * and needs the optional DataForSEO credentials, pages and annotations are
 * convenience. A missing optional step never brings a dismissed card back.
 */
export const REQUIRED_SETUP_STEPS: readonly SetupStepKey[] = [
  "gscConnected",
  "gscFirstData",
];

export type SetupStep = {
  key: SetupStepKey;
  state: SetupStepState;
  required: boolean;
  detail: SetupStepDetail;
};

/** What the database says about one project. Booleans only. */
export type SetupFacts = {
  hasProperty: boolean;
  hasConnection: boolean;
  reauthRequired: boolean;
  /** `project_gsc_properties.last_sync_at` is set. */
  hasSynced: boolean;
  /** An error event belongs to this project's own GSC property. */
  hasSyncError: boolean;
  hasActiveKeyword: boolean;
  hasPages: boolean;
  hasOkSitemap: boolean;
  hasAnnotation: boolean;
};

export type SetupDismissal = {
  openRequired: SetupStepKey[];
  dismissedAt: string;
};

export type SetupProgress = {
  steps: SetupStep[];
  doneCount: number;
  totalCount: number;
  visible: boolean;
  dismissalStale: boolean;
  /** State of optional connections; added by the service, not derived here. */
  gates?: {
    /** Left out where the analytics areas are not shown to the caller. */
    analytics?: "ok" | "missing" | "reauth";
  };
};

const REQUIRED = new Set<SetupStepKey>(REQUIRED_SETUP_STEPS);

export const setupDismissalPropertyKey = (projectCuid: string) =>
  `project-setup-checklist-dismissed:${projectCuid}`;

/** How far back a successful sitemap fetch still counts, in days. */
export const SETUP_SITEMAP_LOOKBACK_DAYS = 90;

export function isSetupStepKey(value: unknown): value is SetupStepKey {
  return (
    typeof value === "string" &&
    (SETUP_STEP_KEYS as readonly string[]).includes(value)
  );
}

/**
 * Turns the facts into the five steps, in display order.
 *
 * `gscFirstData` is deliberately "first data imported", not "sync complete":
 * `last_sync_at` is set after the first of seven levels has imported its newest
 * window; the older months keep arriving afterwards.
 */
export function deriveSetupSteps(facts: SetupFacts): SetupStep[] {
  const connected =
    facts.hasProperty && facts.hasConnection && !facts.reauthRequired;

  const gscConnected: Pick<SetupStep, "state" | "detail"> = connected
    ? { state: "done", detail: null }
    : facts.hasProperty && facts.hasConnection && facts.reauthRequired
      ? { state: "attention", detail: "reauth" }
      : { state: "todo", detail: null };

  let gscFirstData: Pick<SetupStep, "state" | "detail">;
  if (facts.hasSynced) {
    gscFirstData = { state: "done", detail: null };
  } else if (!facts.hasProperty) {
    gscFirstData = { state: "todo", detail: null };
  } else if (facts.hasSyncError) {
    gscFirstData = { state: "attention", detail: "syncError" };
  } else if (!connected) {
    // Nothing can import while access is missing or revoked; step one says so.
    gscFirstData = { state: "todo", detail: null };
  } else {
    gscFirstData = { state: "running", detail: null };
  }

  const pagesDiscovered: Pick<SetupStep, "state" | "detail"> =
    facts.hasOkSitemap
      ? { state: "done", detail: null }
      : facts.hasPages
        ? { state: "done", detail: "noSitemap" }
        : { state: "todo", detail: null };

  const states: Record<SetupStepKey, Pick<SetupStep, "state" | "detail">> = {
    gscConnected,
    gscFirstData,
    serpKeyword: facts.hasActiveKeyword
      ? { state: "done", detail: null }
      : { state: "todo", detail: null },
    pagesDiscovered,
    firstAnnotation: facts.hasAnnotation
      ? { state: "done", detail: null }
      : { state: "todo", detail: null },
  };

  return SETUP_STEP_KEYS.map((key) => ({
    key,
    required: REQUIRED.has(key),
    ...states[key],
  }));
}

/** Required steps that are not done yet. */
export function openRequiredSteps(steps: readonly SetupStep[]): SetupStepKey[] {
  return steps
    .filter((step) => step.required && step.state !== "done")
    .map((step) => step.key);
}

/**
 * Reads a stored dismissal defensively: it is user-property JSON and may be
 * missing, hand-edited or from an older shape. Unknown step keys are dropped
 * and only required keys are kept, so a bad value can never hide more than a
 * well-formed one would.
 */
export function normalizeDismissal(value: unknown): SetupDismissal | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const { openRequired, dismissedAt } = record;
  if (!Array.isArray(openRequired) || typeof dismissedAt !== "string") {
    return null;
  }

  return {
    openRequired: [
      ...new Set(
        openRequired.filter(
          (key): key is SetupStepKey =>
            isSetupStepKey(key) && REQUIRED.has(key),
        ),
      ),
    ],
    dismissedAt,
  };
}

/**
 * Whether the card shows.
 *
 * - Every step done: never.
 * - Never dismissed: always.
 * - Dismissed: only when a required step is open that was not open at
 *   dismissal time, i.e. something that worked has stopped working. Open
 *   optional steps never bring the card back.
 */
export function isChecklistVisible(
  steps: readonly SetupStep[],
  dismissal: SetupDismissal | null,
): boolean {
  if (steps.every((step) => step.state === "done")) return false;
  if (!dismissal) return true;

  const known = new Set(dismissal.openRequired);
  return openRequiredSteps(steps).some((key) => !known.has(key));
}

/**
 * True when a step the dismissal recorded as open has been completed since.
 * The client then asks the server to shorten the record, otherwise
 * "dismiss, connect, disconnect again" would stay hidden.
 */
export function isDismissalStale(
  steps: readonly SetupStep[],
  dismissal: SetupDismissal | null,
): boolean {
  if (!dismissal) return false;

  const open = new Set(openRequiredSteps(steps));
  return dismissal.openRequired.some((key) => !open.has(key));
}

export function buildSetupProgress(
  steps: SetupStep[],
  dismissal: SetupDismissal | null,
): SetupProgress {
  return {
    steps,
    doneCount: steps.filter((step) => step.state === "done").length,
    totalCount: steps.length,
    visible: isChecklistVisible(steps, dismissal),
    dismissalStale: isDismissalStale(steps, dismissal),
  };
}

/** Where a step's action points, relative to the project. `null`: no link. */
const STEP_PATHS: Record<SetupStepKey, string | null> = {
  gscConnected: "/settings/search-console",
  gscFirstData: "/settings/search-console",
  serpKeyword: "/serp-tracking/keywords",
  pagesDiscovered: "/onpage/sitemaps",
  // Opens the chart's annotation dialog; the annotations page cannot create.
  firstAnnotation: null,
};

/** Absolute app path of a step's target, built from the project's cuid. */
export function setupStepPath(
  projectId: string,
  key: SetupStepKey,
): string | null {
  const path = STEP_PATHS[key];
  return path === null ? null : `/project/${projectId}${path}`;
}

/** Every distinct project-relative path the checklist can link to. */
export const SETUP_LINK_PATHS: readonly string[] = [
  ...new Set(
    Object.values(STEP_PATHS).filter((path): path is string => path !== null),
  ),
];
