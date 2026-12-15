import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseStatus,
} from "h3";

import { createPageComparison } from "#server/services/page-comparison/create";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import type { PageComparisonListItemDto } from "~~/shared/types/page-comparison";
import { createPageComparisonBodySchema } from "~~/shared/utils/page-comparison-input";

export default defineEventHandler(
  async (event): Promise<PageComparisonListItemDto> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });
    const { cuid, id } = getRouterParams(event);

    const body = createPageComparisonBodySchema.safeParse(
      await readBody(event),
    );
    if (!body.success) {
      throw createError({ statusCode: 400, statusMessage: "Invalid body" });
    }

    try {
      const item = await createPageComparison(
        session.user.id,
        cuid as string,
        id as string,
        body.data,
      );
      setResponseStatus(event, 202);
      return item;
    } catch (error) {
      handleServiceError(error);
    }
  },
);
