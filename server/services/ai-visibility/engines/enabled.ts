import { getInstanceSetting } from "#server/services/settings/instance-settings";

import { AI_ENGINES, type AiEngine } from "./index";

/**
 * The AI searches switched on (`aiVisibility.engines`), in the registry's
 * order. Only new work goes by this: answers already asked for are still
 * fetched and stored results stay readable.
 */
export async function listEnabledAiEngines(): Promise<AiEngine[]> {
  const enabled = await getInstanceSetting("aiVisibility.engines");
  return Object.values(AI_ENGINES).filter((engine) =>
    enabled.includes(engine.key),
  );
}
