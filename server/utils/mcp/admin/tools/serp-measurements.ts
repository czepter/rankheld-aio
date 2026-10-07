import { z } from "zod";

import {
  diagnoseSerpChangeForMcp,
  inspectSerpMeasurementsForMcp,
  serpHealthForMcp,
} from "#server/services/admin/mcp-serp-measurements";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { SERP_MEASUREMENT_STATUSES } from "~~/shared/utils/serp-measurement";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 92;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Same bound as admin_diagnose_serp_coverage: unbounded time-series scans are the OOM path. */
function invalidRange(from: string, to: string) {
  const days =
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS +
    1;
  if (days >= 1 && days <= MAX_DAYS) return null;
  return {
    status: "invalid_range",
    message: `from must be on/before to and span at most ${MAX_DAYS} days.`,
  };
}

const inspectInput = z.object({
  project_cuid: z.string().min(1),
  serp_keyword_id: z.number().int().positive().optional(),
  from: isoDate,
  to: isoDate,
  status: z.array(z.enum(SERP_MEASUREMENT_STATUSES)).optional(),
  limit: z.number().int().min(1).max(500).default(100),
});

export const adminInspectSerpMeasurementsDef: ToolDef<
  z.infer<typeof inspectInput>
> = {
  name: "admin_inspect_serp_measurements",
  description:
    "Raw SERP measurements of a project's tracked keywords, newest first (UTC days): status ok | partial | failed | empty (plus unknown_legacy for days measured before diagnostics existed), depth_requested / depth_fetched (GAPLESS depth from position 1), pages_ok / failed_pages, provider task id, normalised error_code (timeout | rate_limited | captcha_or_blocked | provider_error | empty_response | parse_error | unknown), retry_count, runtime and SERP features. position / found_url are the project's own domain in that SERP; position null means \"not ranking within the depth\" ONLY when status = ok — for every other status it is unknown. Optional serp_keyword_id and status filter; max 92 days.",
  inputSchema: inspectInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run({ input }) {
    const bad = invalidRange(input.from, input.to);
    if (bad) return bad;
    return inspectSerpMeasurementsForMcp({
      projectCuid: input.project_cuid,
      serpKeywordId: input.serp_keyword_id,
      from: input.from,
      to: input.to,
      statuses: input.status,
      limit: input.limit,
    });
  },
};

const diagnoseInput = z.object({
  project_cuid: z.string().min(1),
  serp_keyword_id: z.number().int().positive(),
  from: isoDate,
  to: isoDate,
});

export const adminDiagnoseSerpChangeDef: ToolDef<
  z.infer<typeof diagnoseInput>
> = {
  name: "admin_diagnose_serp_change",
  description:
    'Why did a keyword\'s SERP position change between two days — measurement problem or real SERP movement? Returns measurement counts per status, a verdict (measurement_issue | serp_movement | mixed | stable | insufficient_data), human-readable reasons, the per-day timeline and the series of valid positions. Complete (ok) measurements are the only ones whose absent domain means "not ranking"; partial/failed/empty days are discounted. insufficient_data when fewer than 3 ok measurements fall in the window (days from before diagnostics count as unknown). Max 92 days.',
  inputSchema: diagnoseInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run({ input }) {
    const bad = invalidRange(input.from, input.to);
    if (bad) return bad;
    return diagnoseSerpChangeForMcp({
      projectCuid: input.project_cuid,
      serpKeywordId: input.serp_keyword_id,
      from: input.from,
      to: input.to,
    });
  },
};

const healthInput = z.object({
  project_cuid: z.string().min(1),
  from: isoDate,
  to: isoDate,
});

export const adminSerpHealthDef: ToolDef<z.infer<typeof healthInput>> = {
  name: "admin_serp_health",
  description:
    "Aggregated SERP measurement quality per project and UTC day: share of ok / partial / failed / empty, most frequent error_code, average depth_fetched, and the number of keyword units without a measurement although they were due (high-frequency units every day; medium/low only once their weekly/monthly window passed, and only when an earlier row inside the window proves it). Max 92 days.",
  inputSchema: healthInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run({ input }) {
    const bad = invalidRange(input.from, input.to);
    if (bad) return bad;
    return serpHealthForMcp({
      projectCuid: input.project_cuid,
      from: input.from,
      to: input.to,
    });
  },
};
