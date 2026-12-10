import { createError, defineEventHandler } from "h3";

import { getAccountCostOverview } from "#server/services/account/tracking-costs";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { AccountCostOverview } from "~~/shared/utils/account-tracking";

export default defineEventHandler(
  async (event): Promise<AccountCostOverview> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    try {
      return await getAccountCostOverview(session.user.id);
    } catch (error) {
      handleServiceError(error);
    }
  },
);
