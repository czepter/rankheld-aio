import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { createTrackedKeywords } from "#server/services/serp/keyword-units";
import { assertAddKeywordsAffordable } from "#server/services/serp/add-spend";
import { hidingAmounts } from "#server/services/spend/owner-amounts";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { maxCostUsdInput } from "~~/shared/utils/cost-estimate";
import { afterTrackedKeywordsAdded } from "#server/utils/serp-keyword-added";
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

      // The price check comes before anything is written: the first measurement
      // runs in a queue job, so this is the only moment to refuse with 402/422.
      const maxCost = maxCostUsdInput.safeParse(body?.maxCostUsd);
      if (!maxCost.success) {
        throw createError({
          statusCode: 400,
          message: "maxCostUsd must be a non-negative number",
        });
      }
      await assertAddKeywordsAffordable(
        project,
        {
          keywords,
          device: body?.device,
          fetchFrequency: body?.fetchFrequency,
          locationCode: body?.locationCode,
          languageCode: body?.languageCode,
        },
        maxCost.data,
      );

      // Anything the request leaves out is filled by the service: project
      // default, then account default, then system default.
      const result = await hidingAmounts(session.user.id, () =>
        createTrackedKeywords(project.id, keywords, {
          locationCode: body?.locationCode,
          languageCode: body?.languageCode,
          device: body?.device,
          fetchFrequency: body?.fetchFrequency,
        }),
      );

      await afterTrackedKeywordsAdded(project.id, result);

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
