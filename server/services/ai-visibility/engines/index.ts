import type { AiVisibilityEngineKey } from "~~/shared/utils/ai-visibility";

import { chatgptEngine } from "./chatgpt";
import { geminiEngine } from "./gemini";
import { googleAiModeEngine } from "./google-ai-mode";
import type { AiEngine } from "./types";

export type { AiAnswer, AiEngine, AiParseResult, AiTaskInput } from "./types";

/** The engines that are built. A new one is one file and one line here. */
export const AI_ENGINES = {
  chatgpt: chatgptEngine,
  gemini: geminiEngine,
  google_ai_mode: googleAiModeEngine,
} satisfies Record<AiVisibilityEngineKey, AiEngine>;

export function findAiEngine(key: string): AiEngine | undefined {
  return Object.hasOwn(AI_ENGINES, key)
    ? AI_ENGINES[key as AiVisibilityEngineKey]
    : undefined;
}
