import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { requireProjectAccess } from "#server/services/projects/access";
import { setOwnProfiles } from "#server/services/projects/own-profiles";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { MAX_OWN_PROFILES } from "~~/shared/utils/own-profiles";

const bodySchema = z
  .object({
    urls: z.array(z.string().max(500)).max(MAX_OWN_PROFILES),
  })
  .strict();

export default defineEventHandler(
  async (event): Promise<{ urls: string[] }> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      // auth -> ownership -> body validation, like serp-defaults.patch.ts.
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

      return await setOwnProfiles(
        session.user.id,
        cuid as string,
        body.data.urls,
      );
    } catch (error) {
      handleServiceError(error);
    }
  },
);
