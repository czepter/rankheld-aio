import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { adminListSchedulesDef, adminTriggerScheduleDef } from "./tools/schedules";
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
];

export const ADMIN_MCP_INSTRUCTIONS =
  "Operator-only Rankheld admin MCP. Read tools inspect schedules, task-event logs, BullMQ queues, and system/user stats. Destructive tools (trigger schedule, retry/drain queue, reveal user emails) return a confirmToken on first call; re-invoke with the token to execute. Never expose raw user emails without an explicit reveal.";
