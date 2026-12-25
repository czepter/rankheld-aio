import type { CostEstimate, ShownAmounts } from "../utils/cost-estimate";
import type { SpendScope } from "./spend";

export type AiVisibilityQuestionState = "active" | "paused";
export type AiVisibilityRunState = "running" | "done" | "skipped";
/**
 * `done`: an answer, checked for the brand and the domain. `no_answer`: the AI
 * search answered without an error but gave no AI answer (an empty text, no AI
 * overview, provider status 40102). `failed`: an error or an answer in a form
 * that could not be read. Only `done` carries `mentioned` and `linked`.
 */
export type AiVisibilityResultState =
  "pending" | "done" | "no_answer" | "failed";

/** Plain text and http(s) links only; never HTML. */
export type AiVisibilitySource = {
  url: string;
  title: string;
  domain: string;
};

export type AiVisibilitySettingsDto = {
  enabled: boolean;
  locationCode: number;
  languageCode: string;
  brandName: string;
  brandVariants: string[];
  costConfirmedAt: string | null;
  /** The AI searches the last cost confirmation named. */
  confirmedEngines: string[];
};

export type AiVisibilitySettingsViewDto = {
  settings: AiVisibilitySettingsDto;
  /** Switched on for the instance. */
  engines: string[];
  /** Of those, the ones this project confirmed and is asked in. */
  activeEngines: string[];
  /** Of those, the ones waiting for this project's confirmation. */
  pendingEngines: string[];
  activeQuestions: number;
  maxActiveQuestions: number;
  /**
   * Per month with the active questions; this and `maxEstimate` count the
   * active AI searches, or while switched off all of `engines`.
   */
  estimate: ShownAmounts<CostEstimate>;
  /** Per month with the most questions a project may have. */
  maxEstimate: ShownAmounts<CostEstimate>;
  /**
   * Whether switching on now starts a run at once (RANKH-141). False when this
   * week (Monday to Sunday, UTC) already has a run that asked: the first run is
   * then next Monday's.
   */
  switchOnRunsNow: boolean;
};

/**
 * What the weekly checks cost with a planned number of active questions
 * (`GET .../ai-visibility/cost-preview?activeQuestions=N`, N from 1 to 10).
 * `engines` are the AI searches the amounts include: the confirmed ones of a
 * switched-on project, else all switched on, as always with `scope=confirm`.
 * Amounts are null while the reader may not see them (`amountsVisible`).
 */
export type AiVisibilityCostPreviewDto = {
  activeQuestions: number;
  engines: string[];
  /** One weekly run: every active question once per AI search. */
  perRun: ShownAmounts<CostEstimate>;
  /** A calendar month: `expectedUsd` for 52/12 runs, `maxUsd` for 6 runs. */
  perMonth: ShownAmounts<CostEstimate>;
  /** The monthly spend limits the checks have to fit in. */
  projectMonth: {
    /** False: no limit applies (see `freeLimit`). Null while amounts are hidden. */
    limited: boolean | null;
    /**
     * What is left this month in the limit that leaves less, as
     * `ProjectSpend.monthFreeUsd`. Null without a limit or while hidden.
     */
    freeUsd: number | null;
    /** Which limit that is. Null without one or while amounts are hidden. */
    freeLimit: "project" | "account" | null;
    /**
     * Whether `perMonth.maxUsd` fits into what is left (true without a limit).
     * Switching on is refused (402 `spend_limit_reached`) when it does not.
     */
    fits: boolean;
    /**
     * The limit that refuses it, also while amounts are hidden. Null when it
     * fits, and for the account cap when the reader is not the project's owner.
     */
    blockedBy: SpendScope | null;
  };
};

/**
 * The consent of every action that raises the cost (switching on, adding or
 * resuming a question while switched on), as for the other paid actions: a
 * reader who sees amounts sends `maxCostUsd` (at least the shown `maxUsd`), one
 * who does not sends `confirmed: true`. Missing: 400 `confirm_required`; too
 * low: 422 `cost_above_max`.
 */
export type AiVisibilityCostConsent = {
  maxCostUsd?: number;
  confirmed?: boolean;
};

/**
 * `PUT .../ai-visibility/settings`. Switching on: consent to `perMonth` of the
 * active questions, naming the preview's `engines` (400 `engines_required`; 409
 * `engines_changed` when the instance switched on others meanwhile).
 */
export type AiVisibilitySettingsBody = AiVisibilityCostConsent & {
  engines?: string[];
  enabled: boolean;
  locationCode: number;
  languageCode: string;
  brandName: string;
  brandVariants: string[];
};

/**
 * `POST .../ai-visibility/confirm` on a switched-on project (else 409
 * `not_enabled`): consent to `perMonth` of the `scope=confirm` preview.
 */
export type AiVisibilityConfirmBody = AiVisibilityCostConsent & {
  engines: string[];
};

/** `POST .../ai-visibility/questions`. Consent to `perMonth` of one question while switched on. */
export type AiVisibilityQuestionBody = AiVisibilityCostConsent & {
  text: string;
};

/** `PATCH .../questions/:questionCuid`. Resuming needs the consent of `POST`. */
export type AiVisibilityQuestionPatch = AiVisibilityCostConsent & {
  text?: string;
  state?: AiVisibilityQuestionState;
};

export type AiVisibilityQuestionDto = {
  cuid: string;
  state: AiVisibilityQuestionState;
  /**
   * The current version. A result with another `versionId` belongs to an
   * older text: until the next run the current one is not checked yet.
   */
  versionId: number;
  text: string;
  createdAt: string;
  updatedAt: string;
};

/**
 * One result. `GET results` lists the newest per question and AI search,
 * paused questions included (they keep their last state).
 */
export type AiVisibilityResultDto = {
  questionCuid: string;
  questionState: AiVisibilityQuestionState;
  versionId: number;
  questionText: string;
  engine: string;
  /** The Monday (UTC) of the run's week: key and order of the weeks. */
  periodStart: string;
  /** When the run took place, ISO time: the date shown for the run. */
  runCreatedAt: string;
  state: AiVisibilityResultState;
  /** Null unless the state is `done`: a failure or no answer is never "not mentioned". */
  mentioned: boolean | null;
  linked: boolean | null;
  failureCode: string | null;
  /** When the answer arrived, or else when it was asked. */
  date: string;
};

export type AiVisibilityRunDto = {
  /** The Monday (UTC) of the run's week: key and order of the weeks. */
  periodStart: string;
  /**
   * When the run took place, ISO time: the date shown for the run. Taking
   * over a skipped run sets it anew.
   */
  createdAt: string;
  state: AiVisibilityRunState;
  skipReason: string | null;
};

export type AiVisibilityResultsDto = {
  latestRun: AiVisibilityRunDto | null;
  results: AiVisibilityResultDto[];
};

export type AiVisibilityQuestionDetailDto = AiVisibilityQuestionDto & {
  versions: { id: number; text: string; createdAt: string }[];
  results: (AiVisibilityResultDto & {
    answerText: string | null;
    sources: AiVisibilitySource[];
  })[];
};
