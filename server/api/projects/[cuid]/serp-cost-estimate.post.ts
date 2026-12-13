import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { ownerAmountsVisible } from "#server/services/spend/owner-amounts";
import { MAX_BULK_TRACKED_KEYWORD_IDS } from "#server/services/serp/writes";
import {
  estimateAddKeywords,
  estimateBulkKeywords,
  MAX_ESTIMATE_KEYWORDS,
  withShownEstimate,
} from "#server/services/serp/cost-estimate";
import type { RowPatch } from "#server/services/serp/budget";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { isSerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import type {
  ShownAddCostEstimate,
  ShownBulkCostEstimate,
} from "~~/shared/utils/serp-cost-estimate";

type EstimateBody = {
  action?: unknown;
  keywords?: unknown;
  ids?: unknown;
  device?: unknown;
  fetchFrequency?: unknown;
  locationCode?: unknown;
  languageCode?: unknown;
  // Bulk only: the action about to be submitted, so the response can say
  // whether it would break the monthly budget.
  active?: unknown;
};

// Same input shape as POST tracked-keywords (newline/comma blob or array), but
// a batch over the cap is rejected instead of truncated so the estimate never
// silently covers fewer keywords than the user typed.
function parseKeywords(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[\n,]/)
      : [];
  return raw
    .map((k) => (typeof k === "string" ? k.trim() : ""))
    .filter((k) => k.length > 0 && k.length <= 200);
}

export default defineEventHandler(
  async (event): Promise<ShownAddCostEstimate | ShownBulkCostEstimate> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      const project = await requireOwnedProject(
        session.user.id,
        cuid as string,
      );

      const body = (await readBody(event)) as EstimateBody | null;

      if (body?.action === "add") {
        const keywords = parseKeywords(body.keywords);
        if (keywords.length === 0) {
          throw createError({ statusCode: 400, message: "No valid keywords" });
        }
        if (keywords.length > MAX_ESTIMATE_KEYWORDS) {
          throw createError({ statusCode: 400, message: "Too many keywords" });
        }
        const input = {
          keywords,
          device: typeof body.device === "string" ? body.device : undefined,
          fetchFrequency:
            typeof body.fetchFrequency === "string"
              ? body.fetchFrequency
              : undefined,
          locationCode:
            typeof body.locationCode === "number"
              ? body.locationCode
              : undefined,
          languageCode:
            typeof body.languageCode === "string" && body.languageCode
              ? body.languageCode
              : undefined,
        };
        // The budget is an amount: not worth computing when it is hidden anyway.
        const withBudget = await ownerAmountsVisible(session.user.id);
        return await withShownEstimate(
          session.user.id,
          estimateAddKeywords(project, input, { withBudget }),
        );
      }

      if (body?.action === "bulk") {
        const ids = Array.isArray(body.ids)
          ? body.ids.filter((id): id is string => typeof id === "string")
          : [];
        if (ids.length === 0) {
          throw createError({
            statusCode: 400,
            statusMessage: "No ids provided",
          });
        }
        if (ids.length > MAX_BULK_TRACKED_KEYWORD_IDS) {
          throw createError({ statusCode: 400, message: "Too many ids" });
        }
        const action: RowPatch = {};
        if (typeof body.active === "boolean") action.active = body.active;
        if (isSerpFetchFrequency(body.fetchFrequency)) {
          action.fetchFrequency = body.fetchFrequency;
        }
        return await withShownEstimate(
          session.user.id,
          estimateBulkKeywords(
            project.id,
            ids,
            Object.keys(action).length > 0 ? action : undefined,
          ),
        );
      }

      throw createError({ statusCode: 400, message: "Invalid action" });
    } catch (error) {
      handleServiceError(error);
    }
  },
);
