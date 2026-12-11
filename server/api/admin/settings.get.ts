import { getInstanceSettings } from "#server/services/settings/instance-settings";
import { requireAdmin } from "#server/utils/require-admin";

/** The instance settings with their defaults filled in. Admin only. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  return getInstanceSettings();
});
