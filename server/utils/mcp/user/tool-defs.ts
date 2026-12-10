import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import {
  rankheldListProjectsDef,
  rankheldGetProjectContextDef,
} from "./tools/projects";
import {
  rankheldAnalyzePerformanceDef,
  rankheldListSyncEventsDef,
} from "./tools/performance";
import { rankheldGetSerpKeywordHistoryDef } from "./tools/serp-history";
import {
  rankheldSearchSerpLocationsDef,
  rankheldListSerpKeywordsDef,
  rankheldAddSerpKeywordsDef,
} from "./tools/serp-keywords";
import {
  rankheldListOwnProfilesDef,
  rankheldAddOwnProfilesDef,
  rankheldRemoveOwnProfilesDef,
} from "./tools/own-profiles";
import { rankheldListRecommendationsDef } from "./tools/recommendations";
import {
  rankheldGetAnnotationTimelineDef,
  rankheldGetMeasureBoardDef,
  rankheldCreateAnnotationDef,
  rankheldUpdateAnnotationDef,
} from "./tools/annotations";
import {
  rankheldSetProjectContextDef,
  rankheldSetKeywordTargetPageDef,
} from "./tools/context-keywords";

export { requireUserScope, userAuthFromCtx } from "./scope-guard";

// Heterogeneous tool defs (`ToolDef<I>` for varying `I`) collected into one
// array; there is no sound covariant supertype for `I` here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous ToolDef<I> array, no sound supertype for I
export const RANKHELD_USER_TOOL_DEFS: ToolDef<any>[] = [
  rankheldListProjectsDef,
  rankheldGetProjectContextDef,
  rankheldAnalyzePerformanceDef,
  rankheldListSyncEventsDef,
  rankheldGetSerpKeywordHistoryDef,
  rankheldSearchSerpLocationsDef,
  rankheldListSerpKeywordsDef,
  rankheldAddSerpKeywordsDef,
  rankheldListOwnProfilesDef,
  rankheldAddOwnProfilesDef,
  rankheldRemoveOwnProfilesDef,
  rankheldListRecommendationsDef,
  rankheldGetAnnotationTimelineDef,
  rankheldGetMeasureBoardDef,
  rankheldCreateAnnotationDef,
  rankheldUpdateAnnotationDef,
  rankheldSetProjectContextDef,
  rankheldSetKeywordTargetPageDef,
];

export const RANKHELD_USER_MCP_INSTRUCTIONS =
  "OAuth-authenticated Rankheld user MCP. Read tools list projects, analyze GSC/CWV performance, read daily SERP tracking history for a keyword, list tracked SERP keywords and search SERP locations, list own profiles, list sync events, read the Maßnahmen recommendations, and read annotations/measures for projects the user owns. Write tools (create/update annotation, set project context, set keyword target page, add SERP keywords, add/remove own profiles) are destructive and return a confirmToken on first call; re-invoke with the token to execute.";
