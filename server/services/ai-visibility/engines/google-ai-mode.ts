import { GOOGLE_AI_MODE_ANSWER_USD } from "~~/shared/utils/ai-visibility-prices";

import {
  answerResult,
  asString,
  baseTask,
  collectFromItems,
  firstResult,
  isEmptyList,
  isRecord,
} from "./common";
import type { AiEngine, AiParseResult } from "./types";

const BASE = "/v3/serp/google/ai_mode";

/** Every element names its type; none at all comes with `items_count` 0. */
function readItems(
  result: Record<string, unknown>,
): Record<string, unknown>[] | null {
  const { items } = result;
  if (items === null && result.items_count === 0) return [];
  if (!Array.isArray(items)) return null;
  const typed = items.every(
    (item) => isRecord(item) && typeof item.type === "string",
  );
  return typed ? (items as Record<string, unknown>[]) : null;
}

/** An overview's text: a string, or null when it holds nothing at all. */
function isOverview(item: Record<string, unknown>): boolean {
  return (
    typeof item.markdown === "string" ||
    (item.markdown === null && isEmptyList(item.items))
  );
}

/** The answer is one `ai_overview` item; its sources are the `references`. */
function parseResult(payload: unknown): AiParseResult {
  const result = firstResult(payload);
  const items = result && readItems(result);
  if (!items) return { kind: "malformed" };
  const overviews = items.filter((item) => item.type === "ai_overview");
  if (!overviews.every(isOverview)) return { kind: "malformed" };
  const markdown = overviews
    .map((item) => asString(item.markdown))
    .join("\n\n");
  const { links, references } = collectFromItems(overviews);
  return answerResult(markdown, references, links);
}

export const googleAiModeEngine: AiEngine = {
  key: "google_ai_mode",
  taskPostPath: `${BASE}/task_post`,
  tasksReadyPath: `${BASE}/tasks_ready`,
  taskGetPath: (id) => `${BASE}/task_get/advanced/${id}`,
  buildTask: baseTask,
  parseResult,
  listPriceUsd: GOOGLE_AI_MODE_ANSWER_USD,
};
