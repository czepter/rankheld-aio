import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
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
  rankheldFetchPaaDef,
  rankheldListPaaLookupsDef,
  rankheldListPaaQuestionsDef,
} from "./tools/paa-questions";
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
import { rankheldAnalyticsReportDef } from "./tools/analytics";
import { rankheldListPageOpportunitiesDef } from "./tools/page-opportunities";
import { rankheldListRecommendationsDef } from "./tools/recommendations";
import { rankheldListOnpageProblemUrlsDef } from "./tools/onpage-problems";
import {
  rankheldGetUrlInspectionsDef,
  rankheldInspectUrlsDef,
} from "./tools/url-inspections";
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
import {
  rankheldSubmitIndexNowDef,
  rankheldGetIndexNowStatusDef,
} from "./tools/indexnow";
import {
  rankheldGetBingPerformanceDef,
  rankheldGetBingCrawlDef,
  rankheldSubmitUrlsBingDef,
} from "./tools/bing";

import {
  rankheldListPageComparisonsDef,
  rankheldGetPageComparisonDef,
  rankheldGetPageComparisonCandidatesDef,
  rankheldStartPageComparisonDef,
  rankheldFetchPageComparisonBacklinksDef,
  rankheldCreateComparisonMeasureDef,
} from "./tools/page-comparisons";

export { userAuthFromCtx } from "./scope-guard";

// Heterogeneous tool defs (`UserToolDef<I>` for varying `I`) collected into one
// array; there is no sound covariant supertype for `I` here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous UserToolDef<I> array, no sound supertype for I
export const RANKHELD_USER_TOOL_DEFS: UserToolDef<any>[] = [
  rankheldListProjectsDef,
  rankheldGetProjectContextDef,
  rankheldAnalyzePerformanceDef,
  rankheldListSyncEventsDef,
  rankheldGetSerpKeywordHistoryDef,
  rankheldListPaaQuestionsDef,
  rankheldFetchPaaDef,
  rankheldListPaaLookupsDef,
  rankheldSearchSerpLocationsDef,
  rankheldListSerpKeywordsDef,
  rankheldAddSerpKeywordsDef,
  rankheldListOwnProfilesDef,
  rankheldAddOwnProfilesDef,
  rankheldRemoveOwnProfilesDef,
  rankheldListRecommendationsDef,
  rankheldListOnpageProblemUrlsDef,
  rankheldAnalyticsReportDef,
  rankheldListPageOpportunitiesDef,
  rankheldGetAnnotationTimelineDef,
  rankheldGetMeasureBoardDef,
  rankheldCreateAnnotationDef,
  rankheldUpdateAnnotationDef,
  rankheldSetProjectContextDef,
  rankheldSetKeywordTargetPageDef,
  rankheldInspectUrlsDef,
  rankheldGetUrlInspectionsDef,
  rankheldSubmitIndexNowDef,
  rankheldGetIndexNowStatusDef,
  rankheldGetBingPerformanceDef,
  rankheldGetBingCrawlDef,
  rankheldSubmitUrlsBingDef,
  rankheldListPageComparisonsDef,
  rankheldGetPageComparisonDef,
  rankheldGetPageComparisonCandidatesDef,
  rankheldStartPageComparisonDef,
  rankheldFetchPageComparisonBacklinksDef,
  rankheldCreateComparisonMeasureDef,
];

export const RANKHELD_USER_MCP_INSTRUCTIONS =
  "OAuth-authenticated Rankheld user MCP. Read tools list projects, analyze GSC/CWV performance, read daily SERP tracking history for a keyword, list the People-also-ask questions of tracked keywords, list tracked SERP keywords and search SERP locations, list own profiles, list sync events, read the Maßnahmen recommendations, read organic-search reports from the connected analytics source (Google Analytics, Matomo, Plausible or Umami), read pages ranked by search opportunity, read annotations/measures, and read what Google's URL inspections said about a page, read Bing Webmaster search performance and crawl state, and read page comparisons (Seitenvergleich: the own page against one or two rival pages for a tracked keyword, with SERP context, on-page signals, Lighthouse, score, gaps and position history), and list the URLs behind each on-page problem with the places that link or list them (rankheld_list_onpage_problem_urls), for projects the user owns. Write tools (submit IndexNow, create/update annotation, make a Maßnahme from a gap of a page comparison, set project context, set keyword target page, add SERP keywords, add/remove own profiles, fetch People-also-ask live, inspect URLs at Google, submit URLs to Bing, start a page comparison, fetch the backlinks of a comparison's pages) are destructive and return a confirmToken on first call; re-invoke with the token to execute. Fetching the backlinks of a comparison costs money; its first call returns the price. A started page comparison runs asynchronously: poll rankheld_get_page_comparison until its status is no longer running.";
