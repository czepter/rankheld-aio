import {
  createError,
  defineEventHandler,
  getQuery,
  getRouterParams,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { exportAuditLighthouse } from "#server/services/audit/lighthouse";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const querySchema = z.object({
  device: z.enum(["mobile", "desktop"]).optional(),
  category: z
    .enum(["performance", "accessibility", "best-practices", "seo"])
    .optional(),
  /** One measurement, by the id the run page lists it under. */
  measurement: z.string().min(1).max(64).optional(),
  /** Adds each measurement's whole Lighthouse result, without screenshots. */
  payload: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

/** The failed audits of a run's measured pages as JSON; optionally the full results. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, runCuid } = getRouterParams(event) as {
    cuid: string;
    runCuid: string;
  };
  const query = querySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid query" });
  }

  try {
    const file = await exportAuditLighthouse(
      session.user.id,
      cuid,
      runCuid,
      query.data,
    );
    setResponseHeaders(event, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
    });
    return file.body;
  } catch (error) {
    handleServiceError(error);
  }
});
