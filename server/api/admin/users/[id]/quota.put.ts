import { z } from "zod";

import { setAccountMeasurementQuota } from "#server/services/serp/measurement-quota";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";
import { MAX_WEEKLY_MEASUREMENTS } from "~~/shared/utils/measurement-quota";

const bodySchema = z.strictObject({
  /** `null` for unlimited. */
  weeklyMeasurements: z
    .number()
    .int()
    .min(0)
    .max(MAX_WEEKLY_MEASUREMENTS)
    .nullable(),
});

/** Sets one account's weekly measurement quota. Admin only. */
export default defineEventHandler(async (event) => {
  const session = await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }
  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }
  try {
    return await setAccountMeasurementQuota(
      session.user.id,
      id,
      body.data.weeklyMeasurements,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
