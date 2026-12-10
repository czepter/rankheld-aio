import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { enqueueProjectRecommendations } from "#server/services/recommendations/enqueue";
import { createTrackedKeywords } from "#server/services/serp/keyword-units";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { enqueueSerpFirstMeasurement } from "#server/utils/serp-enqueue";
import { enqueueVolumeFirstMeasurement } from "#server/utils/serp-volume-enqueue";
import type {
  CreateTrackedKeywordsRequest,
  CreateTrackedKeywordsResponse,
} from "~~/shared/types/serp-rankings";

// Accept a newline/comma-separated blob or an array; cap the batch.
function parseKeywords(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[\n,]/)
      : [];
  const cleaned = raw
    .map((k) => (typeof k === "string" ? k.trim() : ""))
    .filter((k) => k.length > 0 && k.length <= 200);
  return cleaned.slice(0, 500);
}

export default defineEventHandler(
  async (event): Promise<CreateTrackedKeywordsResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      const project = await requireOwnedProject(
        session.user.id,
        cuid as string,
      );

      const body = (await readBody(
        event,
      )) as CreateTrackedKeywordsRequest | null;
      const keywords = parseKeywords(body?.keywords);
      if (keywords.length === 0) {
        throw createError({ statusCode: 400, message: "No valid keywords" });
      }

      // Anything the request leaves out is filled by the service: project
      // default, then account default, then system default.
      const result = await createTrackedKeywords(project.id, keywords, {
        locationCode: body?.locationCode,
        languageCode: body?.languageCode,
        device: body?.device,
        fetchFrequency: body?.fetchFrequency,
      });

      // Automatic first measurement for newly created technical units.
      await enqueueSerpFirstMeasurement(result.serpKeywordIds);
      await enqueueVolumeFirstMeasurement(result.serpKeywordIds);
      // A tracked top query ticks "track-top-query" on a card.
      if (result.created > 0) {
        await enqueueProjectRecommendations(
          project.id,
          "tracked-keyword-added",
        );
      }

      const dtos = await listTrackedKeywordDtos(
        project.id,
        projectDomain(project.rootUrl),
      );

      return {
        created: result.created,
        skipped: result.skipped,
        keywords: dtos,
      };
    } catch (error) {
      handleServiceError(error);
    }
  },
);
