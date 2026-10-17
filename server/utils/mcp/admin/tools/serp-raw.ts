import { z } from "zod";

import { getRawSerpRankingForMcp } from "#server/services/admin/mcp-serp-raw";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const input = z
  .object({
    serp_keyword_id: z.number().int().positive().optional(),
    project_cuid: z.string().min(1).optional(),
    keyword: z.string().min(1).optional(),
    device: z.enum(["desktop", "mobile"]).optional(),
    limit: z.number().int().min(1).max(10).default(3),
  })
  .refine(
    (v) =>
      v.serp_keyword_id !== undefined ||
      (v.project_cuid !== undefined && v.keyword !== undefined),
    { message: "Provide serp_keyword_id, or project_cuid + keyword." },
  );

export const adminGetRawSerpRankingDef: ToolDef<z.infer<typeof input>> = {
  name: "admin_get_raw_serp_ranking",
  description:
    "Raw serp_rankings rows (full stored SERP items JSON, topDomain, resultCount, ...) for one technical unit, newest first — what DataForSEO actually returned on a given night. Standalone by serp_keyword_id, or scoped by project_cuid + keyword (+ optional device to disambiguate desktop/mobile). Returns status: \"ambiguous\" with candidates when the keyword matches more than one tracked keyword.",
  inputSchema: input,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run({ input }) {
    return getRawSerpRankingForMcp({
      serpKeywordId: input.serp_keyword_id,
      projectCuid: input.project_cuid,
      keyword: input.keyword,
      device: input.device,
      limit: input.limit,
    });
  },
};
