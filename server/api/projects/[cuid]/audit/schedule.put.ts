import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { auditOptionsSchema } from "#server/services/audit/options";
import { putAuditSchedule } from "#server/services/audit/schedule";
import { requireProjectAccess } from "#server/services/projects/access";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { isBrowserlessConfigured } from "#server/workers/lib/browserless";

const bodySchema = z
  .object({
    enabled: z.boolean(),
    frequency: z.enum(["weekly", "monthly"]),
    options: auditOptionsSchema,
    notifyOnNewCritical: z.boolean().optional(),
    notifyOnWorsening: z.boolean().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event) as { cuid: string };

  try {
    // A foreign project answers 404 whatever the body says.
    await requireProjectAccess(session.user.id, cuid, "project.write");
    const body = await readValidatedBody(event, bodySchema.safeParse);
    if (!body.success) {
      throw createError({ statusCode: 400, statusMessage: "Invalid body" });
    }
    return await putAuditSchedule(session.user.id, cuid, body.data, {
      renderAvailable: isBrowserlessConfigured(),
    });
  } catch (error) {
    handleServiceError(error);
  }
});
