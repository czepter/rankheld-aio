import * as annotationsMcpService from "#server/services/annotations/mcp";
import { ServiceError } from "#server/services/errors";
import {
  inspectUrls,
  listUrlInspections,
} from "#server/services/gsc/url-inspection";
import { analyzeProjectPerformanceForMcp } from "#server/services/performance/mcp-analyze";
import {
  getProjectContext,
  upsertProjectContextForUser,
} from "#server/services/projects/context";
import { listProjectsPageForUser } from "#server/services/projects/list";
import {
  addOwnProfiles,
  removeOwnProfiles,
} from "#server/services/projects/own-profiles";
import { getOwnProfilesWithSuggestions } from "#server/services/serp/own-profiles";
import { applyKeywordTargetChange } from "#server/services/performance/keyword-target-change";
import { getProjectRecommendations } from "#server/services/recommendations/report";
import { getSerpKeywordHistoryForMcp } from "#server/services/serp/mcp-history";
import { fetchPaaLookup } from "#server/services/serp/paa-live";
import { listPaaLookups } from "#server/services/serp/paa-lookups";
import { listPaaQuestionsForMcp } from "#server/services/serp/paa-questions";
import {
  addSerpKeywordsForMcp,
  listSerpKeywordsForMcp,
  searchSerpLocationsForMcp,
} from "#server/services/serp/mcp-keywords";
import * as syncEventsMcpService from "#server/services/sync-events/mcp";
import { afterTrackedKeywordsAdded } from "#server/utils/serp-keyword-added";

import type { McpRequestAuth } from "../auth";
import {
  rankheldGetAnnotationTimeline,
  rankheldGetMeasureBoard,
} from "./annotations";
import { rankheldAnalyticsReport } from "./analytics";
import { rankheldListOnpageProblemUrls } from "./onpage-problems";
import { rankheldListPageOpportunities } from "./page-opportunities";
import { rankheldAnalyzePerformance } from "./performance";
import { rankheldGetSerpKeywordHistory } from "./serp-history";
import { rankheldListPaaQuestions } from "./paa-questions";
import { rankheldAddSerpKeywords } from "./serp-keywords";
import { rankheldGetProjectContext, rankheldListProjects } from "./projects";
import { rankheldSetProjectContext } from "./project-context";
import { rankheldSetKeywordTargetPage } from "./keyword-target-pages";
import { rankheldListRecommendations } from "./recommendations";
import { rankheldListSyncEvents } from "./sync-events";
import {
  rankheldCreateAnnotation,
  rankheldUpdateAnnotation,
} from "./write-annotations";

export function createRankheldMcpToolHandlers() {
  const projectToolAdapter = {
    async listProjectsForUser(input: {
      userId: string;
      limit: number;
      cursor: number | null;
      projectCuids?: readonly string[] | null;
    }) {
      const page = await listProjectsPageForUser(input.userId, {
        limit: input.limit,
        cursor: input.cursor,
        onlyCuids: input.projectCuids,
      });

      return {
        items: page.items,
        nextCursor: page.nextCursor === null ? null : String(page.nextCursor),
      };
    },
    async getProjectContextForUser(input: {
      userId: string;
      projectCuid: string;
    }) {
      try {
        const context = await getProjectContext(
          input.userId,
          input.projectCuid,
        );
        return {
          cuid: context.cuid,
          name: context.name,
          rootUrl: context.rootUrl,
          syncStatus: context.syncStatus,
          gscProperty: context.gscProperty,
          latestSyncAt: context.latestSyncAt?.toISOString() ?? null,
          persistedContext: context.persistedContext,
        };
      } catch (error) {
        if (error instanceof ServiceError && error.statusCode === 404) {
          return null;
        }
        throw error;
      }
    },
  };

  const performanceRepository = {
    async analyzePerformanceForUser(input: {
      userId: string;
      projectCuid: string;
      from: string;
      to: string;
      focus: "queries" | "pages" | "cwv" | "mixed";
    }) {
      return analyzeProjectPerformanceForMcp(input.userId, input.projectCuid, {
        from: input.from,
        to: input.to,
        focus: input.focus,
      });
    },
  };

  const serpHistoryRepository = {
    async getSerpKeywordHistoryForUser(input: {
      userId: string;
      projectCuid: string;
      trackedKeywordCuid?: string;
      keyword?: string;
      device?: "desktop" | "mobile";
      from: string;
      to: string;
    }) {
      return getSerpKeywordHistoryForMcp({
        userId: input.userId,
        projectCuid: input.projectCuid,
        trackedKeywordCuid: input.trackedKeywordCuid,
        keyword: input.keyword,
        device: input.device,
        dateRange: { from: input.from, to: input.to },
      });
    },
  };

  const serpKeywordRepository = {
    addSerpKeywordsForUser: addSerpKeywordsForMcp,
    afterTrackedKeywordsAdded,
  };

  const recommendationsRepository = {
    getRecommendationsForUser: (input: {
      userId: string;
      projectCuid: string;
    }) => getProjectRecommendations(input.userId, input.projectCuid),
  };

  // Thin delegating adapters onto the MCP-facing service functions — see
  // server/services/sync-events/mcp.ts and server/services/annotations/mcp.ts
  // (sub-project 3, Task 5). This file must not import the database
  // connection or table objects directly; all persistence goes through
  // those services.
  const syncEventRepository = {
    listSyncEventsForUser: syncEventsMcpService.listSyncEventsForUser,
  };

  const annotationRepository = {
    listAnnotationTimelineForUser:
      annotationsMcpService.listAnnotationTimelineForUser,
    listMeasureBoardForUser: annotationsMcpService.listMeasureBoardForUser,
    findAnnotationByIdempotencyKey:
      annotationsMcpService.findAnnotationByIdempotencyKey,
    createAnnotationForUser: annotationsMcpService.createAnnotationForUser,
    updateAnnotationForUser: annotationsMcpService.updateAnnotationForUser,
  };

  const projectContextRepository = {
    upsertProjectContextForUser,
  };

  const keywordTargetPageRepository = {
    setKeywordTargetPageForUser: applyKeywordTargetChange,
  };

  return {
    rankheld_list_projects: ({ input, auth }: ToolHandlerInput) =>
      rankheldListProjects(input, auth, projectToolAdapter),
    rankheld_get_project_context: ({ input, auth }: ToolHandlerInput) =>
      rankheldGetProjectContext(
        input as { project_cuid: string },
        auth,
        projectToolAdapter,
      ),
    rankheld_analyze_performance: ({ input, auth }: ToolHandlerInput) =>
      rankheldAnalyzePerformance(
        input as Parameters<typeof rankheldAnalyzePerformance>[0],
        auth,
        performanceRepository,
      ),
    rankheld_get_serp_keyword_history: ({ input, auth }: ToolHandlerInput) =>
      rankheldGetSerpKeywordHistory(
        input as Parameters<typeof rankheldGetSerpKeywordHistory>[0],
        auth,
        serpHistoryRepository,
      ),
    rankheld_list_paa_questions: ({ input, auth }: ToolHandlerInput) =>
      rankheldListPaaQuestions(
        input as Parameters<typeof rankheldListPaaQuestions>[0],
        auth,
        { listPaaQuestionsForUser: listPaaQuestionsForMcp },
      ),
    rankheld_list_paa_lookups: ({ input, auth }: ToolHandlerInput) =>
      listPaaLookups({
        userId: auth.userId,
        projectCuid: input.project_cuid as string,
        searchCuid: input.search_cuid as string | undefined,
        limit: (input.limit as number | undefined) ?? 100,
      }),
    rankheld_fetch_paa: ({ input, auth }: ToolHandlerInput) =>
      fetchPaaLookup({
        userId: auth.userId,
        projectCuid: input.project_cuid as string,
        keyword: input.keyword as string,
        locationCode: input.location_code as number | undefined,
        languageCode: input.language_code as string | undefined,
        device: input.device as "desktop" | "mobile" | undefined,
        clickDepth: (input.click_depth as number | undefined) ?? 4,
        maxCostUsd: input.max_cost_usd as number | undefined,
      }),
    rankheld_search_serp_locations: ({ input }: ToolHandlerInput) =>
      searchSerpLocationsForMcp({
        countryIsoCode: input.country_iso_code as string | undefined,
        query: input.query as string | undefined,
      }),
    rankheld_list_serp_keywords: ({ input, auth }: ToolHandlerInput) =>
      listSerpKeywordsForMcp({
        userId: auth.userId,
        projectCuid: input.project_cuid as string,
      }),
    rankheld_add_serp_keywords: ({ input, auth }: ToolHandlerInput) =>
      rankheldAddSerpKeywords(
        input as Parameters<typeof rankheldAddSerpKeywords>[0],
        auth,
        serpKeywordRepository,
      ),
    rankheld_list_own_profiles: ({ input, auth }: ToolHandlerInput) =>
      getOwnProfilesWithSuggestions(auth.userId, input.project_cuid as string),
    rankheld_add_own_profiles: ({ input, auth }: ToolHandlerInput) =>
      addOwnProfiles(
        auth.userId,
        input.project_cuid as string,
        input.urls as string[],
      ),
    rankheld_remove_own_profiles: ({ input, auth }: ToolHandlerInput) =>
      removeOwnProfiles(
        auth.userId,
        input.project_cuid as string,
        input.urls as string[],
      ),
    rankheld_analytics_report: ({ input, auth }: ToolHandlerInput) =>
      rankheldAnalyticsReport(
        input as Parameters<typeof rankheldAnalyticsReport>[0],
        auth,
      ),
    rankheld_list_page_opportunities: ({ input, auth }: ToolHandlerInput) =>
      rankheldListPageOpportunities(
        input as Parameters<typeof rankheldListPageOpportunities>[0],
        auth,
      ),
    rankheld_list_recommendations: ({ input, auth }: ToolHandlerInput) =>
      rankheldListRecommendations(
        input as Parameters<typeof rankheldListRecommendations>[0],
        auth,
        recommendationsRepository,
      ),
    rankheld_list_onpage_problem_urls: ({ input, auth }: ToolHandlerInput) =>
      rankheldListOnpageProblemUrls(
        input as Parameters<typeof rankheldListOnpageProblemUrls>[0],
        auth,
      ),
    rankheld_list_sync_events: ({ input, auth }: ToolHandlerInput) =>
      rankheldListSyncEvents(
        input as Parameters<typeof rankheldListSyncEvents>[0],
        auth,
        syncEventRepository,
      ),
    rankheld_get_annotation_timeline: ({ input, auth }: ToolHandlerInput) =>
      rankheldGetAnnotationTimeline(
        input as Parameters<typeof rankheldGetAnnotationTimeline>[0],
        auth,
        annotationRepository,
      ),
    rankheld_get_measure_board: ({ input, auth }: ToolHandlerInput) =>
      rankheldGetMeasureBoard(
        input as Parameters<typeof rankheldGetMeasureBoard>[0],
        auth,
        annotationRepository,
      ),
    rankheld_create_annotation: ({ input, auth }: ToolHandlerInput) =>
      rankheldCreateAnnotation(
        input as Parameters<typeof rankheldCreateAnnotation>[0],
        auth,
        annotationRepository,
      ),
    rankheld_update_annotation: ({ input, auth }: ToolHandlerInput) =>
      rankheldUpdateAnnotation(
        input as Parameters<typeof rankheldUpdateAnnotation>[0],
        auth,
        annotationRepository,
      ),
    rankheld_set_project_context: ({ input, auth }: ToolHandlerInput) =>
      rankheldSetProjectContext(
        input as Parameters<typeof rankheldSetProjectContext>[0],
        auth,
        projectContextRepository,
      ),
    rankheld_inspect_urls: async ({ input, auth }: ToolHandlerInput) => {
      try {
        return await inspectUrls(auth.userId, input.project_cuid as string, {
          urls: input.urls as string[] | undefined,
          pageIds: input.page_cuids as string[] | undefined,
          source: "mcp",
        });
      } catch (error) {
        // An answer an agent can act on, not an error.
        if (
          error instanceof ServiceError &&
          error.data?.code === "gsc_not_connected"
        ) {
          return {
            status: "gsc_not_connected",
            message: "Google Search Console is not connected to this project.",
          };
        }
        throw error;
      }
    },
    rankheld_get_url_inspections: ({ input, auth }: ToolHandlerInput) =>
      listUrlInspections(auth.userId, input.project_cuid as string, {
        pageId: input.page_cuid as string | undefined,
        limit: input.limit as number | undefined,
      }),
    rankheld_set_keyword_target_page: ({ input, auth }: ToolHandlerInput) =>
      rankheldSetKeywordTargetPage(
        input as Parameters<typeof rankheldSetKeywordTargetPage>[0],
        auth,
        keywordTargetPageRepository,
      ),
  };
}

type ToolHandlerInput = {
  input: Record<string, unknown>;
  auth: McpRequestAuth;
};
