import { createError, defineEventHandler } from "h3";

import { listLanguages } from "#server/services/dataforseo/reference-data";
import { auth } from "#server/utils/auth";
import type { DataForSeoLanguageDto } from "~~/shared/types/dataforseo";

export default defineEventHandler(
  async (
    event,
  ): Promise<{
    languages: DataForSeoLanguageDto[];
  }> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const languages = await listLanguages();
    return { languages };
  },
);
