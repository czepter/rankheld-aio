import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { estimateDomainWatch } from "#server/services/domain-metrics/watch";
import { auth } from "#server/utils/auth";
import { domainWatchEstimateBodySchema } from "#server/utils/domain-metrics-body";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.spend",
    );

    const body = await readValidatedBody(
      event,
      domainWatchEstimateBodySchema.safeParse,
    );
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    return await estimateDomainWatch(
      session.user.id,
      cuid as string,
      body.data.interval,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
