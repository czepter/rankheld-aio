import { GOOGLE_AI_MODE_ANSWER_USD } from "~~/shared/utils/ai-visibility-prices";

import {
  answerResult,
  asString,
  baseTask,
  collectFromItems,
  firstResult,
  isRecord,
} from "./common";
import type { AiEngine, AiParseResult } from "./types";

const BASE = "/v3/serp/google/ai_mode";

/** The answer is one `ai_overview` item; its sources are the `references`. */
function parseResult(payload: unknown): AiParseResult {
  const result = firstResult(payload);
  if (!result) return { ok: false, code: "no_result" };
  const items = (Array.isArray(result.items) ? result.items : []).filter(
    (item) => isRecord(item) && item.type === "ai_overview",
  ) as Record<string, unknown>[];
  const markdown = items.map((item) => asString(item.markdown)).join("\n\n");
  const { links, references } = collectFromItems(items);
  return answerResult(markdown, references, links);
}

export const googleAiModeEngine: AiEngine = {
  key: "google_ai_mode",
  taskPostPath: `${BASE}/task_post`,
  taskGetPath: (id) => `${BASE}/task_get/advanced/${id}`,
  buildTask: baseTask,
  parseResult,
  listPriceUsd: GOOGLE_AI_MODE_ANSWER_USD,
};
