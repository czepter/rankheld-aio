import { z } from "zod";

import {
  REPORT_DEFAULT_LIMIT,
  REPORT_MAX_LIMIT,
} from "#server/services/analytics/reports";
import { ANALYTICS_PROVIDER_IDS } from "~~/shared/utils/analytics-sources";

/** An IANA zone name the runtime knows. */
function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const connectionIdSchema = z.number().int().positive();
const siteIdSchema = z.string().trim().min(1).max(253);

/**
 * Body of POST /api/projects/[cuid]/analytics-connect. `gaConnectionId` and
 * `propertyId` are the Google names of `connectionId` and `siteId`; the shape
 * of a site id is the source's to check.
 */
export const gaConnectBodySchema = z
  .object({
    provider: z.enum(ANALYTICS_PROVIDER_IDS).default("google"),
    connectionId: connectionIdSchema.optional(),
    gaConnectionId: connectionIdSchema.optional(),
    siteId: siteIdSchema.optional(),
    propertyId: siteIdSchema.optional(),
    backfillMonths: z.number().int().min(1).max(14).optional(),
    reconnect: z.boolean().optional(),
    replaceStoredData: z.boolean().optional(),
    timeZone: z
      .string()
      .max(64)
      .refine(isTimeZone, { message: "Unknown time zone" })
      .optional(),
  })
  .strict()
  .refine((body) => body.connectionId ?? body.gaConnectionId, {
    message: "connectionId is required",
  })
  .refine((body) => body.siteId ?? body.propertyId, {
    message: "siteId is required",
  });

/** A token as the sources issue them: printable, without spaces. */
const tokenSchema = z
  .string()
  .trim()
  .regex(/^[\x21-\x7e]{8,4096}$/, { message: "Invalid token" });

/** Body of POST /api/analytics/token-connections. */
export const createTokenConnectionBodySchema = z
  .object({
    provider: z.enum(["matomo", "plausible", "umami"]),
    hosting: z.enum(["cloud", "own"]),
    baseUrl: z.string().trim().max(500).optional(),
    token: tokenSchema,
    siteId: siteIdSchema.optional(),
  })
  .strict();

/** Body of POST /api/analytics/token-connections/[id]/token. */
export const replaceTokenBodySchema = z.object({ token: tokenSchema }).strict();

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

/** Query of GET /api/projects/[cuid]/analytics/summary: 28 days, 3 or 12 months. */
export const summaryQuerySchema = z.object({
  days: z.coerce
    .number()
    .pipe(z.union([z.literal(28), z.literal(91), z.literal(365)]))
    .default(28),
});

export const eventsQuerySchema = z.object({
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(5),
});
