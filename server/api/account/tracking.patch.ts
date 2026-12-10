import { createError, defineEventHandler, readBody } from "h3";

import { updateAccountTrackingSettings } from "#server/services/account/tracking-settings";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import {
  parseAccountTrackingPatch,
  type AccountTrackingSettings,
} from "~~/shared/utils/account-tracking";

export default defineEventHandler(
  async (event): Promise<AccountTrackingSettings> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const parsed = parseAccountTrackingPatch(await readBody(event));
    if (!parsed.ok) {
      throw createError({ statusCode: 400, statusMessage: parsed.message });
    }

    try {
      return await updateAccountTrackingSettings(session.user.id, parsed.value);
    } catch (error) {
      handleServiceError(error);
    }
  },
);
