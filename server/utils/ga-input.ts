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

/** A real calendar day, `YYYY-MM-DD`. */
export const calendarIsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      const parsed = new Date(`${value}T00:00:00Z`);
      return (
        !Number.isNaN(parsed.getTime()) &&
        parsed.toISOString().startsWith(value)
      );
    },
    { message: "Invalid date" },
  );
const isoDate = calendarIsoDate;

export const MAX_RANGE_DAYS = 3 * 366;

/** The range rules of every report entry point (REST and MCP). */
export function isReportRangeOrdered(startDate: string, endDate: string) {
  return startDate <= endDate;
}
export function isReportRangeWithinCap(startDate: string, endDate: string) {
  return (
    (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 <= MAX_RANGE_DAYS
  );
}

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
  .refine((body) => isReportRangeOrdered(body.startDate, body.endDate), {
    message: "startDate must not be after endDate",
  })
  .refine((body) => isReportRangeWithinCap(body.startDate, body.endDate), {
    message: "The range is longer than three years",
  });

export const unmatchedQuerySchema = z.object({
  startDate: isoDate,
  endDate: isoDate,
  page: z.coerce.number().int().min(1).default(1),
});
