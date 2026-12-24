import { z } from "zod";

import { createAccountInvitation } from "#server/services/admin/account-invitations";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";
import { MAX_MONTHLY_BUDGET_USD } from "~~/shared/utils/account-tracking";
import { MAX_WEEKLY_MEASUREMENTS } from "~~/shared/utils/measurement-quota";
import {
  INVITATION_SERP_DEPTH,
  isAllowedSerpDepth,
} from "~~/shared/utils/serp-depth";

const bodySchema = z.strictObject({
  note: z.string().trim().min(1).max(200),
  weeklyMeasurements: z
    .number()
    .int()
    .min(0)
    .max(MAX_WEEKLY_MEASUREMENTS)
    .default(70),
  monthlySpendUsd: z
    .number()
    .min(0)
    .max(MAX_MONTHLY_BUDGET_USD)
    .multipleOf(0.01)
    .default(1),
  serpDepth: z
    .number()
    .refine(isAllowedSerpDepth)
    .default(INVITATION_SERP_DEPTH),
});

/**
 * Creates an invitation. The answer is the only place the link ever appears.
 * Admin only.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdmin(event);
  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }
  setResponseHeader(event, "cache-control", "no-store");
  try {
    return await createAccountInvitation(session.user.id, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
