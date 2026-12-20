import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { isUniqueViolation } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { addCompetitor } from "#server/services/serp/competitors";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

const bodySchema = z.object({
  domain: z.string().trim().min(1).max(255),
  label: z.string().trim().max(120).optional(),
});

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    const body = await readValidatedBody(event, bodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    try {
      const competitor = await addCompetitor(
        project.id,
        body.data.domain,
        body.data.label ?? null,
      );
      return { competitor };
    } catch (error) {
      // Same dead check as the three group-writes services had (spec 6.3
      // finding 5): drizzle wraps the driver error, so the `23505` is on
      // `error.cause.code` and a bare `error.code` test never matched. A
      // duplicate domain answered with an uncaught 500.
      if (isUniqueViolation(error))
        throw createError({
          statusCode: 409,
          statusMessage: "Domain wird bereits getrackt",
        });
      throw error;
    }
  } catch (error) {
    handleServiceError(error);
  }
});
