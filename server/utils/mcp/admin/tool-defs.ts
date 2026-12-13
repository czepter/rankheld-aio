import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import {
  adminListSchedulesDef,
  adminTriggerScheduleDef,
} from "./tools/schedules";
import { adminQueryTaskEventsDef } from "./tools/task-events";
import {
  adminListQueuesDef,
  adminInspectFailedJobsDef,
  adminRetryFailedJobsDef,
  adminDrainQueueDef,
} from "./tools/queues";
import {
  adminGetStatsDef,
  adminListUsersDef,
  adminDataForSeoStatusDef,
} from "./tools/stats";
import { adminRecoverSerpTasksDef } from "./tools/dataforseo-recover";
import { adminRepairGotoRankingsDef } from "./tools/dataforseo-repair-goto";
import { adminReprocessSerpRawDef } from "./tools/serp-reprocess-raw";
import { adminBackfillSerpOwnPositionsDef } from "./tools/serp-backfill-own-positions";
import { adminGetRawSerpRankingDef } from "./tools/serp-raw";
import { adminDiagnoseSerpCoverageDef } from "./tools/serp-coverage";
import {
  adminDiagnoseSerpChangeDef,
  adminInspectSerpMeasurementsDef,
  adminSerpHealthDef,
} from "./tools/serp-measurements";

// Heterogeneous tool defs (`ToolDef<I>` for varying `I`) collected into one
// array; there is no sound covariant supertype for `I` here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous ToolDef<I> array, no sound supertype for I
export const ADMIN_MCP_TOOL_DEFS: ToolDef<any>[] = [
  adminListSchedulesDef,
  adminTriggerScheduleDef,
  adminQueryTaskEventsDef,
  adminListQueuesDef,
  adminInspectFailedJobsDef,
  adminRetryFailedJobsDef,
  adminDrainQueueDef,
  adminGetStatsDef,
  adminListUsersDef,
  adminDataForSeoStatusDef,
  adminRecoverSerpTasksDef,
  adminRepairGotoRankingsDef,
  adminReprocessSerpRawDef,
  adminBackfillSerpOwnPositionsDef,
  adminGetRawSerpRankingDef,
  adminDiagnoseSerpCoverageDef,
  adminInspectSerpMeasurementsDef,
  adminDiagnoseSerpChangeDef,
  adminSerpHealthDef,
];

export const ADMIN_MCP_INSTRUCTIONS =
  "Operator-only Rankheld admin MCP. Read tools inspect schedules, task-event logs, BullMQ queues, system/user stats, and raw SERP ranking rows (by serp_keyword_id or by project + keyword), per-day SERP coverage for a project (why keywords drop out of the ranking count), and SERP measurement diagnostics (raw per-measurement status/depth, a measurement-problem-vs-SERP-movement verdict per keyword, daily measurement health). Destructive tools (trigger schedule, retry/drain queue, reveal user emails, recover SERP tasks, repair goto rankings, reprocess stored raw SERP payloads, backfill own SERP positions) return a confirmToken on first call; re-invoke with the token to execute. Never expose raw user emails without an explicit reveal.";
