import { z } from "zod";

import {
  REPORT_DEFAULT_LIMIT,
  REPORT_MAX_LIMIT,
} from "#server/services/analytics/reports";

/** Body of POST /api/projects/[cuid]/analytics-connect. */
export const gaConnectBodySchema = z
  .object({
    gaConnectionId: z.number().int().positive(),
    propertyId: z
      .string()
      .trim()
      .regex(/^\d{1,20}$/),
    backfillMonths: z.number().int().min(1).max(14).optional(),
    reconnect: z.boolean().optional(),
    replaceStoredData: z.boolean().optional(),
  })
  .strict();

/** Body of DELETE /api/projects/[cuid]/analytics-connect. */
export const gaDisconnectBodySchema = z
  .object({ deleteData: z.boolean() })
  .strict();

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => new Date(`${value}T00:00:00Z`).toISOString().startsWith(value),
    {
      message: "Invalid date",
    },
  );

const MAX_RANGE_DAYS = 3 * 366;

/** Body of POST /api/projects/[cuid]/analytics/reports/[report]. */
export const analyticsReportBodySchema = z
  .object({
    startDate: isoDate,
    endDate: isoDate,
    limit: z
      .number()
      .int()
      .min(1)
      .max(REPORT_MAX_LIMIT)
      .default(REPORT_DEFAULT_LIMIT),
    offset: z.number().int().min(0).default(0),
    organicOnly: z.boolean().default(true),
  })
  .strict()
  .refine((body) => body.startDate <= body.endDate, {
    message: "startDate must not be after endDate",
  })
  .refine(
    (body) =>
      (Date.parse(body.endDate) - Date.parse(body.startDate)) / 86_400_000 <=
      MAX_RANGE_DAYS,
    { message: "The range is longer than three years" },
  );

export const unmatchedQuerySchema = z.object({
  startDate: isoDate,
  endDate: isoDate,
  page: z.coerce.number().int().min(1).default(1),
});
