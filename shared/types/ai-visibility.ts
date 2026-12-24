import type { CostEstimate, ShownAmounts } from "../utils/cost-estimate";

export type AiVisibilityQuestionState = "active" | "paused";
export type AiVisibilityRunState = "running" | "done" | "skipped";
export type AiVisibilityResultState = "pending" | "done" | "failed";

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
};

export type AiVisibilitySettingsViewDto = {
  settings: AiVisibilitySettingsDto;
  engines: string[];
  activeQuestions: number;
  maxActiveQuestions: number;
  /** Per month with the active questions. */
  estimate: ShownAmounts<CostEstimate>;
  /** Per month with the most questions a project may have. */
  maxEstimate: ShownAmounts<CostEstimate>;
};

export type AiVisibilityQuestionDto = {
  cuid: string;
  state: AiVisibilityQuestionState;
  text: string;
  createdAt: string;
  updatedAt: string;
};

export type AiVisibilityResultDto = {
  questionCuid: string;
  versionId: number;
  questionText: string;
  engine: string;
  periodStart: string;
  state: AiVisibilityResultState;
  /** Null unless the state is `done`: a failure is never "not mentioned". */
  mentioned: boolean | null;
  linked: boolean | null;
  failureCode: string | null;
  /** When the answer arrived, or else when it was asked. */
  date: string;
};

export type AiVisibilityRunDto = {
  periodStart: string;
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
