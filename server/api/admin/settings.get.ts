import { getCheckedInstanceSettings } from "#server/services/settings/instance-settings";
import { requireAdmin } from "#server/utils/require-admin";

/**
 * The instance settings with their defaults filled in, and the keys whose
 * stored value is not valid (they read as their default, so the page can say
 * that a limit is not what it looks like). Admin only.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  return getCheckedInstanceSettings();
});
