import type { AiVisibilitySource } from "~~/shared/types/ai-visibility";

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

export type AiParseResult =
  ({ ok: true } & AiAnswer) | { ok: false; code: string };

/** One AI answer engine, asked through the provider's task queue. */
export type AiEngine = {
  key: string;
  taskPostPath: string;
  taskGetPath(id: string): string;
  buildTask(input: AiTaskInput): Record<string, unknown>;
  /** Reads a successful `task_get` answer. */
  parseResult(payload: unknown): AiParseResult;
  listPriceUsd: number;
};
