import { CHATGPT_ANSWER_USD } from "~~/shared/utils/ai-visibility-prices";

import { baseTask, parseScraperResult } from "./common";
import type { AiEngine } from "./types";

const BASE = "/v3/ai_optimization/chat_gpt/llm_scraper";

export const chatgptEngine: AiEngine = {
  key: "chatgpt",
  taskPostPath: `${BASE}/task_post`,
  tasksReadyPath: `${BASE}/tasks_ready`,
  taskGetPath: (id) => `${BASE}/task_get/advanced/${id}`,
  buildTask: baseTask,
  parseResult: parseScraperResult,
  listPriceUsd: CHATGPT_ANSWER_USD,
};
