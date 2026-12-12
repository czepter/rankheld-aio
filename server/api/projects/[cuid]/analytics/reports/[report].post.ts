import { createError, getRouterParams, readValidatedBody } from "h3";

import {
  ANALYTICS_REPORT_KEYS,
  runAnalyticsReport,
  type AnalyticsReportKey,
} from "#server/services/analytics/reports";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { auth } from "#server/utils/auth";
import { analyticsReportBodySchema } from "#server/utils/ga-input";
import { handleServiceError } from "#server/utils/service-error-http";

/** One live report, cached for an hour. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, report } = getRouterParams(event) as {
    cuid: string;
    report: string;
  };

  try {
    await requireOwnedProject(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }

  if (!ANALYTICS_REPORT_KEYS.includes(report as AnalyticsReportKey)) {
    throw createError({ statusCode: 404, statusMessage: "Unknown report" });
  }

  const body = await readValidatedBody(
    event,
    analyticsReportBodySchema.safeParse,
  );
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await runAnalyticsReport(
      session.user.id,
      cuid,
      report as AnalyticsReportKey,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
