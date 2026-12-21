/**
 * Per-tool inputs of the MCP tenant isolation matrix
 * (server/utils/mcp/user/__tests__/isolation-matrix.itest.ts). No database
 * import here: the registry unit test reads this module too.
 *
 * Lives in server/test and not next to the matrix because the unit project
 * collects every file under a `__tests__` directory as a test file.
 */
import { z } from "zod";

import type {
  McpChildKind,
  UserToolDef,
} from "#server/utils/mcp/sdk/tool-wrapper";

/** The cuids of one seeded project and of one object of each kind in it. */
export type IsolationIds = {
  project: string;
  /** Root address of the seeded project; own pages of a comparison live under it. */
  rootUrl: string;
  children: Record<McpChildKind, string>;
};

export const ISOLATION_CHILD_KINDS: readonly McpChildKind[] = [
  "annotation",
  "tracked_keyword",
  "keyword_query",
  "page",
  "research_search",
  "page_comparison",
];

export type IsolationFixture = {
  /** Minimal input that succeeds on the project the ids belong to. */
  input(ids: IsolationIds): Record<string, unknown>;
  /**
   * Fields to drop when a child param is probed, because they would take
   * precedence over it.
   */
  without?: Record<string, string[]>;
};

const range = { from: "2026-07-01", to: "2026-07-14" };
const onlyProject = (ids: IsolationIds) => ({ project_cuid: ids.project });

export const ISOLATION_FIXTURES: Record<string, IsolationFixture> = {
  rankheld_list_projects: { input: () => ({}) },
  rankheld_get_project_context: { input: onlyProject },
  rankheld_analyze_performance: {
    input: (ids) => ({ project_cuid: ids.project, date_range: range }),
  },
  rankheld_list_sync_events: { input: onlyProject },
  rankheld_get_serp_keyword_history: {
    input: (ids) => ({
      project_cuid: ids.project,
      tracked_keyword_cuid: ids.children.tracked_keyword,
      date_range: range,
    }),
  },
  rankheld_list_paa_questions: {
    input: (ids) => ({
      project_cuid: ids.project,
      tracked_keyword_cuid: ids.children.tracked_keyword,
    }),
  },
  rankheld_list_paa_lookups: {
    input: (ids) => ({
      project_cuid: ids.project,
      search_cuid: ids.children.research_search,
    }),
  },
  rankheld_fetch_paa: {
    input: (ids) => ({
      project_cuid: ids.project,
      keyword: "isolation probe",
    }),
  },
  rankheld_search_serp_locations: { input: () => ({}) },
  rankheld_list_serp_keywords: { input: onlyProject },
  rankheld_add_serp_keywords: {
    input: (ids) => ({
      project_cuid: ids.project,
      keywords: ["isolation probe"],
    }),
  },
  rankheld_list_own_profiles: { input: onlyProject },
  rankheld_add_own_profiles: {
    input: (ids) => ({
      project_cuid: ids.project,
      urls: ["instagram.com/isolation-probe"],
    }),
  },
  rankheld_remove_own_profiles: {
    input: (ids) => ({
      project_cuid: ids.project,
      urls: ["instagram.com/isolation-probe"],
    }),
  },
  rankheld_list_recommendations: { input: onlyProject },
  rankheld_list_onpage_problem_urls: {
    input: (ids) => ({ project_cuid: ids.project, problem: "httpError" }),
  },
  rankheld_analytics_report: {
    input: (ids) => ({
      project_cuid: ids.project,
      report: "organic_summary",
      date_range: { from: "2026-07-01", to: "2026-07-31" },
    }),
  },
  rankheld_list_page_opportunities: { input: onlyProject },
  rankheld_get_annotation_timeline: { input: onlyProject },
  rankheld_get_measure_board: { input: onlyProject },
  rankheld_create_annotation: {
    input: (ids) => ({
      project_cuid: ids.project,
      date: "2026-07-10",
      note: "isolation probe",
    }),
  },
  rankheld_update_annotation: {
    input: (ids) => ({
      project_cuid: ids.project,
      annotation_cuid: ids.children.annotation,
      note: "isolation probe",
    }),
  },
  rankheld_set_project_context: {
    input: (ids) => ({
      project_cuid: ids.project,
      context_key: "isolation",
      content: "isolation probe",
    }),
  },
  rankheld_get_indexnow_status: { input: onlyProject },
  rankheld_submit_indexnow: {
    input: (ids) => ({
      project_cuid: ids.project,
      urls: ["https://isolation-probe.example/page"],
    }),
  },
  rankheld_get_bing_performance: {
    input: (ids) => ({ project_cuid: ids.project, dimension: "query" }),
  },
  rankheld_get_bing_crawl: { input: onlyProject },
  rankheld_submit_urls_bing: {
    input: (ids) => ({
      project_cuid: ids.project,
      urls: ["https://isolation-probe.example/page"],
    }),
  },
  rankheld_set_keyword_target_page: {
    input: (ids) => ({
      project_cuid: ids.project,
      keyword_query_cuid: ids.children.keyword_query,
      target_page_cuid: ids.children.page,
    }),
    without: {
      keyword_query: ["keyword_query_cuid"],
      tracked_keyword_cuid: ["keyword_query_cuid"],
    },
  },
  rankheld_inspect_urls: {
    input: (ids) => ({
      project_cuid: ids.project,
      urls: ["https://isolation-probe.example/landing"],
    }),
    // The foreign page id must be the only target, so it reaches the lookup.
    without: { page_cuids: ["urls"] },
  },
  rankheld_get_url_inspections: {
    input: (ids) => ({
      project_cuid: ids.project,
      page_cuid: ids.children.page,
    }),
  },
  rankheld_list_page_comparisons: {
    input: (ids) => ({
      project_cuid: ids.project,
      tracked_keyword_cuid: ids.children.tracked_keyword,
    }),
  },
  rankheld_get_page_comparison: {
    input: (ids) => ({
      project_cuid: ids.project,
      page_comparison_cuid: ids.children.page_comparison,
    }),
  },
  rankheld_get_page_comparison_candidates: {
    input: (ids) => ({
      project_cuid: ids.project,
      tracked_keyword_cuid: ids.children.tracked_keyword,
    }),
  },
  rankheld_start_page_comparison: {
    // The own page is on the tenant's domain (seedProject: `${rootUrl}/...`);
    // the rivals are other hosts. The matrix suites mock the address check
    // and the queue, so nothing is fetched or enqueued.
    input: (ids) => ({
      project_cuid: ids.project,
      tracked_keyword_cuid: ids.children.tracked_keyword,
      own_url: `${ids.rootUrl}/landing`,
      rival_urls: ["https://rival-probe.example/a"],
    }),
  },
  rankheld_fetch_page_comparison_backlinks: {
    input: (ids) => ({
      project_cuid: ids.project,
      page_comparison_cuid: ids.children.page_comparison,
      slots: [0],
      // A paid read is only confirmed with a ceiling the caller named.
      max_cost_usd: 1,
    }),
  },
  rankheld_create_comparison_measure: {
    // wordCount is a gap of the seeded comparison (thin own page, long rival).
    input: (ids) => ({
      project_cuid: ids.project,
      page_comparison_cuid: ids.children.page_comparison,
      gap_key: "wordCount",
      title: "isolation probe",
    }),
  },
};

/** Field names of an input schema, nested objects included. */
function fieldNames(schema: unknown): string[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return fieldNames(schema.unwrap());
  }
  if (schema instanceof z.ZodArray) return fieldNames(schema.element);
  if (!(schema instanceof z.ZodObject)) return [];
  return Object.entries(schema.shape as Record<string, unknown>).flatMap(
    ([name, field]) => [name, ...fieldNames(field)],
  );
}

const ID_FIELD = /_(cuid|id)s?$/;

/**
 * What keeps a tool out of the matrix or lets an id slip past it. Empty for a
 * complete registry; every message names the tool.
 */
export function isolationRegistryProblems(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous UserToolDef<I> array
  defs: readonly UserToolDef<any>[],
  fixtures: Record<string, IsolationFixture> = ISOLATION_FIXTURES,
): string[] {
  const problems: string[] = [];
  const names = new Set(defs.map((def) => def.name));

  for (const name of Object.keys(fixtures)) {
    if (!names.has(name)) {
      problems.push(`remove the isolation fixture for ${name}: no such tool`);
    }
  }

  for (const def of defs) {
    if (!fixtures[def.name]) {
      problems.push(`add an isolation fixture for ${def.name}`);
    }

    // Also a type error, but nothing typechecks every server file.
    if (!def.scope || !def.access) {
      problems.push(`${def.name}: declare scope and access`);
      continue;
    }

    const fields = fieldNames(def.inputSchema);
    const project =
      def.access.project === "none" ? null : def.access.project.param;
    const children = def.access.children ?? [];

    for (const { param, kind } of children) {
      if (!ISOLATION_CHILD_KINDS.includes(kind)) {
        problems.push(`${def.name}: no fixture id for child kind "${kind}"`);
      }
      if (!fields.includes(param)) {
        problems.push(`${def.name}: access names unknown field "${param}"`);
      }
    }
    if (project !== null && !fields.includes(project)) {
      problems.push(`${def.name}: access names unknown field "${project}"`);
    }

    const declared = new Set([project, ...children.map((c) => c.param)]);
    for (const field of fields) {
      if (ID_FIELD.test(field) && !declared.has(field)) {
        problems.push(
          `${def.name}: field "${field}" is not declared in access`,
        );
      }
    }
  }

  return problems;
}
