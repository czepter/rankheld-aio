import { z } from "zod";

import { updateProjectAnnotation } from "#server/services/annotations/writes";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";

const bodySchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().trim().min(1).max(1000),
    keywords: z.array(z.string()).default([]),
    pages: z.array(z.string()).default([]),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  const annotationCuid = getRouterParam(event, "annotationCuid");
  if (!projectCuid || !annotationCuid) {
    throw createError({ statusCode: 404 });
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
    const annotation = await updateProjectAnnotation(
      session.user.id,
      projectCuid,
      annotationCuid,
      {
        date: body.data.date,
        note: body.data.note,
        keywords: body.data.keywords,
        pages: body.data.pages,
      },
    );

    return { annotation };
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
