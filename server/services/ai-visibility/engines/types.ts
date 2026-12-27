import type { AiVisibilitySource } from "~~/shared/types/ai-visibility";
import type { AiVisibilityEngineKey } from "~~/shared/utils/ai-visibility";

export type AiTaskInput = {
  question: string;
  locationCode: number;
  languageCode: string;
  tag: string;
};

/** An answer as the provider sent it: foreign content, not yet sanitized. */
export type AiAnswer = {
  answerText: string;
  sources: AiVisibilitySource[];
  links: string[];
};

/**
 * `no_answer`: well-formed, but the AI search gave no answer. `malformed`: not
 * in the documented shape, so nothing can be said about the answer.
 */
export type AiParseResult =
  | ({ kind: "answer" } & AiAnswer)
  | { kind: "no_answer" }
  | { kind: "malformed" };

/** One AI answer engine, asked through the provider's task queue. */
export type AiEngine = {
  key: AiVisibilityEngineKey;
  taskPostPath: string;
  tasksReadyPath: string;
  taskGetPath(id: string): string;
  buildTask(input: AiTaskInput): Record<string, unknown>;
  /** Reads a successful `task_get` answer. */
  parseResult(payload: unknown): AiParseResult;
  listPriceUsd: number;
};
