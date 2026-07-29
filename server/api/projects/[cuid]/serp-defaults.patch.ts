import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { updateSerpDefaults } from "#server/services/projects/serp-defaults";
import { auth } from "#server/utils/auth";

// A wrong-typed `locationCode` (e.g. the string "2840") used to silently
// normalize to `null` and overwrite a project's valid existing defaults with
// no error to the caller. Validate explicitly instead, matching the
// admin/users/[id].patch.ts pattern: safeParse, 400 on failure. `languageCode:
// ""` is still accepted here (the service layer normalizes it to `null`,
// same as before) — only genuinely wrong-typed input is rejected.
const bodySchema = z
  .object({
    locationCode: z.number().int().nullable().optional(),
    languageCode: z.string().nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event): Promise<{
  defaultSerpLocationCode: number | null;
  defaultSerpLanguageCode: string | null;
}> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    // Preserve the existing order: auth -> ownership -> body validation.
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const body = await readValidatedBody(event, bodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    return await updateSerpDefaults(project.id, {
      locationCode: body.data.locationCode,
      languageCode: body.data.languageCode,
    });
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
