import { z } from "zod";

import { setAccountSerpDepth } from "#server/services/admin/account-serp-depth";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";
import { isAllowedSerpDepth } from "~~/shared/utils/serp-depth";

const bodySchema = z.strictObject({
  /** `null` for the instance value. */
  serpDepth: z.number().refine(isAllowedSerpDepth).nullable(),
});

/** Sets one account's SERP depth. Admin only. */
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
    return await setAccountSerpDepth(session.user.id, id, body.data.serpDepth);
  } catch (error) {
    handleServiceError(error);
  }
});
