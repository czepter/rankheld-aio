import { z } from "zod";
import { maxCostUsdInput } from "~~/shared/utils/cost-estimate";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { userAuthFromCtx } from "../scope-guard";

const handlers = createRankheldMcpToolHandlers();

const searchSerpLocationsInput = z.object({
  country_iso_code: z.string().length(2).optional(),
  query: z.string().max(100).optional(),
});

export const rankheldSearchSerpLocationsDef: UserToolDef<
  z.infer<typeof searchSerpLocationsInput>
> = {
  name: "rankheld_search_serp_locations",
  description:
    'Find the location_code and language_code for SERP tracking. Without country_iso_code: countries (query filters by name or ISO code) and all language codes. With country_iso_code (e.g. "DE") and a query of at least 2 characters: up to 25 matching cities and regions of that country; names are English ("Munich", not "München").',
  inputSchema: searchSerpLocationsInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:analysis:read",
  access: { project: "none" },
  run: async ({ input, ctx }) => {
    return handlers.rankheld_search_serp_locations({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const listSerpKeywordsInput = z.object({ project_cuid: z.string().min(1) });

export const rankheldListSerpKeywordsDef: UserToolDef<
  z.infer<typeof listSerpKeywordsInput>
> = {
  name: "rankheld_list_serp_keywords",
  description:
    "List a project's tracked SERP keywords with location, language, device, fetch frequency, active state and latest position. checkedDepth is how far the latest result list was checked: with position null and positionUnknown false the project is not in the top checkedDepth, which can be less than the measurement depth when Google's list ended early; with positionUnknown true the list ended too early to tell.",
  inputSchema: listSerpKeywordsInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:analysis:read",
  access: { capability: "project.read", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    return handlers.rankheld_list_serp_keywords({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const addSerpKeywordsInput = z.object({
  project_cuid: z.string().min(1),
  keywords: z.array(z.string().trim().min(1).max(200)).min(1).max(500),
  location_code: z.number().int().positive().optional(),
  language_code: z.string().min(1).optional(),
  fetch_frequency: z.enum(["low", "medium", "high"]).optional(),
  max_cost_usd: maxCostUsdInput,
  confirmToken: z.string().optional(),
});

export const rankheldAddSerpKeywordsDef: UserToolDef<
  z.infer<typeof addSerpKeywordsInput>
> = {
  name: "rankheld_add_serp_keywords",
  description:
    "Start SERP tracking for search terms in a project; each new keyword is measured right away and then on its schedule, which costs money; max_cost_usd refuses the call when the worst-case price is above it, and a spend limit can refuse it too, as can the owner's weekly measurement quota (nothing is added then). location_code and language_code come from rankheld_search_serp_locations. Defaults: the project's location and language (Germany/de if unset), medium (weekly; high = daily, low = monthly). A location_code other than the project's, without language_code, uses that location's language. Only desktop is tracked. One call sets one location; call again for another. Keywords the project already tracks on the same location and language are counted as skipped and left unchanged.",
  inputSchema: addSerpKeywordsInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  // Nothing is overwritten, but it costs money: clients should ask first.
  annotations: { destructiveHint: true, idempotentHint: true },
  // Makes Claude Code ask the human on every call, whatever its permission
  // mode or allow rules say. The confirmToken alone can be sent by the agent.
  meta: { "anthropic/requiresUserInteraction": true },
  scope: "rankheld:keyword:write",
  access: { capability: "project.spend", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_add_serp_keywords({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};
