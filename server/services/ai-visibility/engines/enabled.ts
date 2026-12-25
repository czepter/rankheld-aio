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

export type ProjectAiEngines = {
  /** Every AI search switched on for the instance. */
  enabled: AiEngine[];
  /** Switched on and named in the cost confirmation: asked and paid. */
  active: AiEngine[];
  /** Switched on, but waiting for this project's confirmation (RANKH-129). */
  pending: AiEngine[];
};

/**
 * The AI searches of one project. While it is not switched on, none is active
 * and none waits: switching on confirms all that are enabled.
 */
export async function projectAiEngines(
  settings: { enabled: boolean; costConfirmedEngines: string[] } | undefined,
): Promise<ProjectAiEngines> {
  const enabled = await listEnabledAiEngines();
  if (!settings?.enabled) return { enabled, active: [], pending: [] };
  const confirmed = new Set(settings.costConfirmedEngines);
  return {
    enabled,
    active: enabled.filter((engine) => confirmed.has(engine.key)),
    pending: enabled.filter((engine) => !confirmed.has(engine.key)),
  };
}
