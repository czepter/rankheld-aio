import { createError, defineEventHandler } from "h3";

import { getAccountTrackingSettings } from "#server/services/account/tracking-settings";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { AccountTrackingSettings } from "~~/shared/utils/account-tracking";

export default defineEventHandler(
  async (event): Promise<AccountTrackingSettings> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    try {
      return await getAccountTrackingSettings(session.user.id);
    } catch (error) {
      handleServiceError(error);
    }
  },
);
