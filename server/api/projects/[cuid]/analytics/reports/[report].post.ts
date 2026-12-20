import { createError, getRouterParams, readValidatedBody } from "h3";

import {
  ARCHIVE_REPORT_KEYS,
  runArchiveReport,
  type ArchiveReportKey,
} from "#server/services/analytics/read";
import {
  ANALYTICS_REPORT_KEYS,
  runAnalyticsReport,
  type AnalyticsReportKey,
} from "#server/services/analytics/reports";
import { requireProjectAccess } from "#server/services/projects/access";
import { auth } from "#server/utils/auth";
import { analyticsReportBodySchema } from "#server/utils/ga-input";
import { handleServiceError } from "#server/utils/service-error-http";

/** One report: live and cached for an hour, or read from the archive. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, report } = getRouterParams(event) as {
    cuid: string;
    report: string;
  };

  try {
    await requireProjectAccess(session.user.id, cuid, "project.read");
  } catch (error) {
    handleServiceError(error);
  }

  const archived = ARCHIVE_REPORT_KEYS.includes(report as ArchiveReportKey);
  if (
    !archived &&
    !ANALYTICS_REPORT_KEYS.includes(report as AnalyticsReportKey)
  ) {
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
    if (archived) {
      return await runArchiveReport(
        session.user.id,
        cuid,
        report as ArchiveReportKey,
        body.data,
      );
    }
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
