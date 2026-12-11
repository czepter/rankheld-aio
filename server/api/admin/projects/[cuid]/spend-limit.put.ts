import { z } from "zod";

import { setProjectSpendLimit } from "#server/services/spend/project-spend";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

const bodySchema = z.strictObject({
  /** A USD amount (2 decimals), `null` for unlimited, `"inherit"` for the instance default. */
  monthlyUsd: z.union([
    z.number().min(0).max(1_000_000).multipleOf(0.01),
    z.null(),
    z.literal("inherit"),
  ]),
});

/** Sets one project's monthly cost limit. Admin only. */
export default defineEventHandler(async (event) => {
  const session = await requireAdmin(event);
  const cuid = getRouterParam(event, "cuid");
  if (!cuid) {
    throw createError({ statusCode: 400, statusMessage: "Missing cuid" });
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
    return await setProjectSpendLimit(
      session.user.id,
      cuid,
      body.data.monthlyUsd,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
