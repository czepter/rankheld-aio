import { z } from "zod";

import { setAccountSpendLimit } from "#server/services/spend/account-spend";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

const bodySchema = z.strictObject({
  /** `null` for unlimited. Whole cents. */
  monthlySpendUsd: z
    .number()
    .min(0)
    .max(1_000_000)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
      message: "At most 2 decimals",
    })
    .nullable(),
});

/** Sets one account's monthly spend cap. Admin only. */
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
    return await setAccountSpendLimit(
      session.user.id,
      id,
      body.data.monthlySpendUsd,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
