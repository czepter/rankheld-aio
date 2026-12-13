import { z } from "zod";

import { START_PAGE_ITEMS } from "~~/shared/utils/start-page-checklist";

export const startPageChecklistBodySchema = z
  .object({
    checked: z.array(z.enum(START_PAGE_ITEMS)).max(START_PAGE_ITEMS.length),
  })
  .strict();
