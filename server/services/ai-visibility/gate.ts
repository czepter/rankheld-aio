import { ServiceError } from "#server/services/errors";
import { getInstanceSetting } from "#server/services/settings/instance-settings";

/**
 * The instance switch of AI visibility (RANKH-110). While `aiVisibility.enabled`
 * is off every route answers 404 and nothing is posted.
 */
export async function isAiVisibilityEnabled(): Promise<boolean> {
  return getInstanceSetting("aiVisibility.enabled");
}

export async function assertAiVisibilityEnabled(): Promise<void> {
  if (!(await isAiVisibilityEnabled()))
    throw new ServiceError(404, "Not found");
}
