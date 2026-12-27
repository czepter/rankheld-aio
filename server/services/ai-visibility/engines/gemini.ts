import { GEMINI_ANSWER_USD } from "~~/shared/utils/ai-visibility-prices";

import { baseTask, parseScraperResult } from "./common";
import type { AiEngine } from "./types";

const BASE = "/v3/ai_optimization/gemini/llm_scraper";

/**
 * Unconfirmed: which languages and countries the provider offers for Gemini.
 * The docs say only "over 40 languages" and publish no list, so German and
 * Germany are not confirmed one by one (2026-12-24). A refused market shows as
 * failed results with the provider's status code.
 */
export const geminiEngine: AiEngine = {
  key: "gemini",
  taskPostPath: `${BASE}/task_post`,
  tasksReadyPath: `${BASE}/tasks_ready`,
  taskGetPath: (id) => `${BASE}/task_get/advanced/${id}`,
  buildTask: baseTask,
  // Gemini cites inline as `[www.example.de](url)`; that is a source, not the
  // answer naming the site.
  parseResult: (payload) =>
    parseScraperResult(payload, { hostLabelIsCitation: true }),
  listPriceUsd: GEMINI_ANSWER_USD,
};
