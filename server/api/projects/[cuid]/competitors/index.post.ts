import { createError, defineEventHandler, getRouterParams, readValidatedBody } from "h3";
import { z } from "zod";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { addCompetitor } from "#server/services/serp/competitors";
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
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const body = await readValidatedBody(event, bodySchema.safeParse);
    if (!body.success) {
      throw createError({ statusCode: 400, statusMessage: "Invalid body", data: body.error.flatten() });
    }

    try {
      const competitor = await addCompetitor(project.id, body.data.domain, body.data.label ?? null);
      return { competitor };
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === "23505") throw createError({ statusCode: 409, statusMessage: "Domain wird bereits getrackt" });
      throw error;
    }
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError(
        error.statusCode < 500
          ? { statusCode: error.statusCode, statusMessage: error.message }
          : { statusCode: error.statusCode },
      );
    }
    throw error;
  }
});
