import { z } from "zod";

import {
  EDITABLE_MEASURE_STATUSES,
  MEASURE_DESCRIPTION_MAX,
  MEASURE_PRIORITIES,
  MEASURE_TITLE_MAX,
} from "~~/shared/types/measures";

/** The request bodies of the measure endpoints. */

const title = z
  .string()
  .trim()
  .min(1)
  .max(MEASURE_TITLE_MAX)
  .refine((value) => !/[\r\n]/.test(value), "No line break in the title");
const description = z.string().trim().max(MEASURE_DESCRIPTION_MAX);
const priority = z.enum(MEASURE_PRIORITIES).nullable();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/* Links are kept as typed: a page url may hold a comma. */
const keywords = z.array(z.string().max(300)).max(200);
const pages = z.array(z.string().max(2048)).max(200);

export const createMeasureBodySchema = z
  .object({
    title,
    description: description.default(""),
    status: z.enum(["planned", "in_progress", "done"]).default("planned"),
    priority: priority.default(null),
    doneOn: day.optional(),
    keywords: keywords.optional(),
    pages: pages.optional(),
    comparison: z
      .object({ id: z.string().min(1), gapKey: z.string().min(1) })
      .strict()
      .optional(),
  })
  .strict();

export const patchMeasureBodySchema = z
  .object({
    title: title.optional(),
    description: description.optional(),
    status: z.enum(EDITABLE_MEASURE_STATUSES).optional(),
    priority: priority.optional(),
    doneOn: day.optional(),
    keywords: keywords.optional(),
    pages: pages.optional(),
  })
  .strict()
  .refine(
    (body) => Object.values(body).some((value) => value !== undefined),
    "At least one field is required",
  );
