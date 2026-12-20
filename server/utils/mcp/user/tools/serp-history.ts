import { z } from "zod";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { userAuthFromCtx } from "../scope-guard";

const handlers = createRankheldMcpToolHandlers();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

const serpKeywordHistoryInput = z
  .object({
    project_cuid: z.string().min(1),
    tracked_keyword_cuid: z.string().optional(),
    keyword: z.string().optional(),
    device: z.enum(["desktop", "mobile"]).optional(),
    date_range: z.object({ from: isoDate, to: isoDate }),
  })
  .refine(
    (v) => v.tracked_keyword_cuid !== undefined || v.keyword !== undefined,
    {
      message: "Provide tracked_keyword_cuid or keyword.",
    },
  );

export const rankheldGetSerpKeywordHistoryDef: UserToolDef<
  z.infer<typeof serpKeywordHistoryInput>
> = {
  name: "rankheld_get_serp_keyword_history",
  description:
    'Daily SERP tracking history for one of the caller\'s tracked keywords — position, change, ranking URL/title, features, and the GSC overlay, the same data the SERP tracking detail page shows. Identify the keyword by tracked_keyword_cuid, or by keyword text (+ optional device to disambiguate desktop/mobile). Returns status: "ambiguous" with candidates when keyword text matches more than one tracked keyword. gscAvgPosition and gscClicks always cover the last 28 days up to today, independent of date_range; features reflect the latest measurement only.',
  inputSchema: serpKeywordHistoryInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:analysis:read",
  access: {
    capability: "project.read",
    project: { param: "project_cuid" },
    children: [{ param: "tracked_keyword_cuid", kind: "tracked_keyword" }],
  },
  run: async ({ input, ctx }) => {
    return handlers.rankheld_get_serp_keyword_history({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};
