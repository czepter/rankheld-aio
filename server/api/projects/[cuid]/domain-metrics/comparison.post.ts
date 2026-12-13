import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { fetchDomainComparison } from "#server/services/domain-metrics/compare";
import { auth } from "#server/utils/auth";
import { domainCompareBodySchema } from "#server/utils/domain-metrics-body";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    await requireOwnedProject(session.user.id, cuid as string);

    const body = await readValidatedBody(
      event,
      domainCompareBodySchema.safeParse,
    );
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    return await fetchDomainComparison(
      session.user.id,
      cuid as string,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
