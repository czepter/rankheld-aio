import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";
import { InstanceSettingsPatchSchema } from "~~/shared/utils/instance-settings";

/**
 * Changes any subset of the instance settings. A limit is a USD amount with at
 * most 2 decimals, or `null` for "no limit". Admin only.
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
    return await updateInstanceSettings(session.user.id, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
