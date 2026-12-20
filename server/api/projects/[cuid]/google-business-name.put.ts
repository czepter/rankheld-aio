import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { requireProjectAccess } from "#server/services/projects/access";
import { setGoogleBusinessName } from "#server/services/projects/google-business-name";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

const bodySchema = z.object({ name: z.string().max(200) }).strict();

export default defineEventHandler(
  async (event): Promise<{ name: string | null }> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      // auth -> ownership -> body validation, like own-profiles.put.ts.
      await requireProjectAccess(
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

      return await setGoogleBusinessName(
        session.user.id,
        cuid as string,
        body.data.name,
      );
    } catch (error) {
      handleServiceError(error);
    }
  },
);
