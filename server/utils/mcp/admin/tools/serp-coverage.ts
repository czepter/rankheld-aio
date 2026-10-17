import { z } from "zod";

import { diagnoseSerpCoverageForMcp } from "#server/services/admin/mcp-serp-coverage";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 30;
const MAX_DAYS = 92;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const input = z.object({
  project_cuid: z.string().min(1),
  start_date: isoDate.optional(),
  end_date: isoDate.optional(),
  keyword: z.string().min(1).optional(),
});

const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const adminDiagnoseSerpCoverageDef: ToolDef<z.infer<typeof input>> = {
  name: "admin_diagnose_serp_coverage",
  description:
    'Why do tracked keywords drop out of a project\'s "ranking keywords" count on some days? Per active keyword and UTC day: status ranked | not_found (row stored, own domain absent — see rank depth, resultCount, lookalike nearMatches) | missing (no serp_rankings row — see the serp_task_log tasks enqueued that day). Also lists retrieved tasks whose result is on no stored row (overwritten by a same-day crawl or re-dated), and per-day totals matching the SERP chart. Defaults to the last 30 days, max 92; optional keyword narrows to one.',
  inputSchema: input,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run({ input, ctx }) {
    const endDate = input.end_date ?? toIso(ctx.nowMs());
    const endMs = Date.parse(`${endDate}T00:00:00Z`);
    const startDate =
      input.start_date ?? toIso(endMs - (DEFAULT_DAYS - 1) * DAY_MS);
    const days = (endMs - Date.parse(`${startDate}T00:00:00Z`)) / DAY_MS + 1;
    if (!(days >= 1 && days <= MAX_DAYS)) {
      return {
        status: "invalid_range",
        message: `start_date must be on/before end_date and span at most ${MAX_DAYS} days.`,
      };
    }
    return diagnoseSerpCoverageForMcp({
      projectCuid: input.project_cuid,
      startDate,
      endDate,
      keyword: input.keyword,
    });
  },
};
