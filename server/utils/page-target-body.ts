import { z } from "zod";

import {
  MAX_TARGET_KEYWORD_LENGTH,
  MAX_TARGET_PLACE_LENGTH,
} from "~~/shared/utils/page-target";

/**
 * Body of the page target route. The bounds here only stop abusive payloads;
 * the service trims and names the real limits in its message.
 */
export const pageTargetBodySchema = z
  .object({
    keyword: z.string().max(MAX_TARGET_KEYWORD_LENGTH * 4),
    place: z
      .string()
      .max(MAX_TARGET_PLACE_LENGTH * 4)
      .nullish(),
  })
  .strict();
