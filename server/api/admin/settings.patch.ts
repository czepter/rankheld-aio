import {
  getCheckedInstanceSettings,
  updateInstanceSettings,
} from "#server/services/settings/instance-settings";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";
import { InstanceSettingsPatchSchema } from "~~/shared/utils/instance-settings";

/**
 * Changes any subset of the instance settings. A limit is a USD amount with at
 * most 2 decimals, or `null` for "no limit". Answers like the GET: the values
 * and the keys whose stored value is invalid. Admin only.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdmin(event);
  const body = await readValidatedBody(
    event,
    InstanceSettingsPatchSchema.safeParse,
  );
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }
  try {
    await updateInstanceSettings(session.user.id, body.data);
    return await getCheckedInstanceSettings();
  } catch (error) {
    handleServiceError(error);
  }
});
