/**
 * Requests that get a route past its own validation to its project door, for
 * the route access matrix (server/api/projects/__tests__/route-access-matrix.itest.ts).
 * A route that checks its body before it checks the project would otherwise
 * answer 400 to everybody and prove nothing. Routes not listed here are called
 * with an empty body and the placeholder `x` for every path parameter.
 *
 * Bodies come from the route's own schema where it is exported
 * (`sampleOf`), and are written out where the schema is local to the route.
 */
import { z } from "zod";

import {
  backlinkDomainsBodySchema,
  backlinkLinksBodySchema,
  backlinkPagesBodySchema,
  backlinkTablesExportBodySchema,
  backlinkTablesReopenBodySchema,
} from "#server/utils/backlink-tables-body";
import {
  backlinkArchiveBodySchema,
  backlinkEstimateBodySchema,
  backlinkHistoryBodySchema,
  backlinkReopenBodySchema,
  backlinkSummaryBodySchema,
} from "#server/utils/backlinks-body";
import {
  addCompetitorsBodySchema,
  discoveryBodySchema,
  discoveryEstimateBodySchema,
  gapBodySchema,
  gapEstimateBodySchema,
} from "#server/utils/competitor-research-body";
import {
  domainEstimateBodySchema,
  domainKeywordsBodySchema,
  domainOverviewBodySchema,
  domainPagesBodySchema,
} from "#server/utils/domain-research-body";
import {
  keywordResearchBodySchema,
  keywordResearchRunBodySchema,
} from "#server/utils/keyword-research-body";
import { createMeasureBodySchema } from "#server/utils/measure-input";
import {
  paaLookupBodySchema,
  paaLookupEstimateBodySchema,
} from "#server/utils/paa-lookup-body";
import {
  bulkDeleteBodySchema,
  bulkTagsBodySchema,
  importBodySchema,
  importPreviewBodySchema,
  refreshBodySchema,
  refreshRunBodySchema,
  saveKeywordsBodySchema,
  tagCreateBodySchema,
  tagPatchBodySchema,
} from "#server/utils/saved-keywords-body";
import { SerpPreviewRequestSchema } from "~~/shared/utils/serp-preview";

import type { RouteProbe } from "#server/test/route-capabilities";

type JsonSchema = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  minItems?: number;
  minLength?: number;
  minimum?: number;
  exclusiveMinimum?: number;
  format?: string;
};

function sampleOfJson(node: JsonSchema): unknown {
  if (node.const !== undefined) return node.const;
  if (node.enum) return node.enum[0];
  const branches = node.anyOf ?? node.oneOf;
  if (branches) return sampleOfJson(branches[0]!);
  const type = Array.isArray(node.type) ? node.type[0] : node.type;
  switch (type) {
    case "object": {
      const out: Record<string, unknown> = {};
      for (const key of node.required ?? []) {
        out[key] = sampleOfJson(node.properties?.[key] ?? {});
      }
      return out;
    }
    case "array":
      return Array.from({ length: node.minItems ?? 0 }, () =>
        sampleOfJson(node.items ?? {}),
      );
    case "integer":
    case "number":
      return (
        node.minimum ??
        (node.exclusiveMinimum !== undefined ? node.exclusiveMinimum + 1 : 1)
      );
    case "boolean":
      return false;
    case "string":
      return node.format === "uri"
        ? "https://example.com"
        : "x".repeat(Math.max(1, node.minLength ?? 1));
    default:
      return null;
  }
}

/** The smallest body a schema accepts: its required fields, first enum values. */
export function sampleOf(schema: z.ZodType): unknown {
  return sampleOfJson(
    z.toJSONSchema(schema, {
      io: "input",
      unrepresentable: "any",
    }) as JsonSchema,
  );
}

const body = (schema: z.ZodType): RouteProbe => ({ body: sampleOf(schema) });
const date = "2026-07-01";
const files = { format: "csv", locale: "de" } as const;

export const ROUTE_PROBES: Record<string, RouteProbe> = {
  "GET /api/projects/:cuid/ai-visibility/cost-preview": {
    query: { activeQuestions: "3" },
  },
  "PUT /api/projects/:cuid/ai-visibility/settings": {
    body: {
      enabled: false,
      locationCode: 2276,
      languageCode: "de",
      brandName: "Probe",
      brandVariants: [],
    },
  },
  "POST /api/projects/:cuid/ai-visibility/confirm": {
    body: { engines: ["chatgpt"] },
  },
  "POST /api/projects/:cuid/ai-visibility/questions": {
    body: { text: "Probe question" },
  },
  "PATCH /api/projects/:cuid/ai-visibility/questions/:questionCuid": {
    body: { text: "Probe question" },
  },
  "POST /api/teams": { body: { name: "Probe" } },
  "PATCH /api/teams/:teamCuid": { body: { name: "Probe" } },
  "PATCH /api/teams/:teamCuid/members/:memberCuid": {
    body: { role: "viewer" },
  },
  "POST /api/teams/:teamCuid/invitations": {
    body: { email: "probe@example.com", role: "viewer" },
  },
  "POST /api/teams/:teamCuid/properties": { body: { projectCuids: ["x"] } },
  "POST /api/teams/:teamCuid/properties/remove": {
    body: { projectCuids: ["x"] },
  },
  "PATCH /api/projects/:cuid/members/:memberCuid": { body: { role: "viewer" } },
  "PUT /api/projects/:cuid/mails": { body: { enabled: false } },
  "PUT /api/projects/:cuid/weekly-report": { body: { enabled: false } },
  "POST /api/projects/:cuid/transfer": {
    body: { memberCuid: "missing-member" },
  },
  "POST /api/projects/:cuid/invitations": {
    body: { email: "invitee@example.com", role: "viewer" },
  },
  "POST /api/projects/:cuid/share-links": {
    body: {
      view: "serp_overview",
      periodDays: 28,
      expiresInDays: null,
      locale: "de",
    },
  },
  "POST /api/projects/:cuid/annotations": { body: { date, note: "x" } },
  "PUT /api/projects/:cuid/annotations/:annotationCuid": {
    body: { date, note: "x" },
  },
  "PUT /api/projects/:cuid/backlinks/archive": body(backlinkArchiveBodySchema),
  "POST /api/projects/:cuid/exports/:table": { body: { ...files } },
  "POST /api/projects/:cuid/keyword-metrics/estimate": body(refreshBodySchema),
  "POST /api/projects/:cuid/keyword-metrics/refresh":
    body(refreshRunBodySchema),
  "POST /api/projects/:cuid/keyword-tags": body(tagCreateBodySchema),
  "PATCH /api/projects/:cuid/keyword-tags/:tagId": {
    params: { tagId: "1" },
    body: sampleOf(tagPatchBodySchema),
  },
  "DELETE /api/projects/:cuid/keyword-tags/:tagId": { params: { tagId: "1" } },
  "POST /api/projects/:cuid/measures": body(createMeasureBodySchema),
  "PATCH /api/projects/:cuid/measures/:measureCuid": { body: { title: "x" } },
  "PATCH /api/projects/:cuid/queries/:query/target-page": {
    body: { targetPageCuid: "x" },
  },
  "POST /api/projects/:cuid/research/backlinks/estimate": body(
    backlinkEstimateBodySchema,
  ),
  "POST /api/projects/:cuid/research/backlinks/export": {
    body: { table: "archive", ...files },
  },
  "POST /api/projects/:cuid/research/backlinks/history": body(
    backlinkHistoryBodySchema,
  ),
  "POST /api/projects/:cuid/research/backlinks/links": body(
    backlinkLinksBodySchema,
  ),
  "POST /api/projects/:cuid/research/backlinks/pages": body(
    backlinkPagesBodySchema,
  ),
  "POST /api/projects/:cuid/research/backlinks/referring-domains": body(
    backlinkDomainsBodySchema,
  ),
  "POST /api/projects/:cuid/research/backlinks/reopen": body(
    backlinkReopenBodySchema,
  ),
  "POST /api/projects/:cuid/research/backlinks/summary": body(
    backlinkSummaryBodySchema,
  ),
  "POST /api/projects/:cuid/research/backlinks/tables/export": body(
    backlinkTablesExportBodySchema,
  ),
  "POST /api/projects/:cuid/research/backlinks/tables/reopen": body(
    backlinkTablesReopenBodySchema,
  ),
  "POST /api/projects/:cuid/research/competitors": body(discoveryBodySchema),
  "POST /api/projects/:cuid/research/competitors/add": body(
    addCompetitorsBodySchema,
  ),
  "POST /api/projects/:cuid/research/competitors/estimate": body(
    discoveryEstimateBodySchema,
  ),
  "POST /api/projects/:cuid/research/competitors/export": {
    body: { searchCuid: "x", ...files },
  },
  "POST /api/projects/:cuid/research/domain/estimate": body(
    domainEstimateBodySchema,
  ),
  "POST /api/projects/:cuid/research/domain/export": {
    body: { target: "example.com", table: "keywords", pages: [1], ...files },
  },
  "POST /api/projects/:cuid/research/domain/keywords": body(
    domainKeywordsBodySchema,
  ),
  "POST /api/projects/:cuid/research/domain/overview": body(
    domainOverviewBodySchema,
  ),
  "POST /api/projects/:cuid/research/domain/pages": body(domainPagesBodySchema),
  "POST /api/projects/:cuid/research/domain/reopen": body(
    domainEstimateBodySchema,
  ),
  "POST /api/projects/:cuid/research/keyword-gap": body(gapBodySchema),
  "POST /api/projects/:cuid/research/keyword-gap/estimate": body(
    gapEstimateBodySchema,
  ),
  "POST /api/projects/:cuid/research/keyword-gap/export": {
    body: { searchCuid: "x", ...files },
  },
  "POST /api/projects/:cuid/research/keywords": body(
    keywordResearchRunBodySchema,
  ),
  "POST /api/projects/:cuid/research/keywords/estimate": body(
    keywordResearchBodySchema,
  ),
  "POST /api/projects/:cuid/research/keywords/export": {
    body: { searchCuid: "x", seed: "x", ...files },
  },
  "POST /api/projects/:cuid/research/keywords/metrics": {
    body: { searchCuid: "x", seed: "x", keywords: [] },
  },
  "POST /api/projects/:cuid/research/questions": body(paaLookupBodySchema),
  "POST /api/projects/:cuid/research/questions/estimate": body(
    paaLookupEstimateBodySchema,
  ),
  "POST /api/projects/:cuid/saved-keywords": body(saveKeywordsBodySchema),
  "POST /api/projects/:cuid/saved-keywords/bulk-delete":
    body(bulkDeleteBodySchema),
  "POST /api/projects/:cuid/saved-keywords/bulk-tags": body(bulkTagsBodySchema),
  "POST /api/projects/:cuid/saved-keywords/export": { body: { ...files } },
  "POST /api/projects/:cuid/saved-keywords/import": body(importBodySchema),
  "POST /api/projects/:cuid/saved-keywords/import/preview": body(
    importPreviewBodySchema,
  ),
  "POST /api/projects/:cuid/serp-previews": body(SerpPreviewRequestSchema),
  "POST /api/projects/:cuid/serp-previews/estimate": body(
    SerpPreviewRequestSchema,
  ),
  "POST /api/projects/:cuid/sitemaps": {
    body: { url: "https://example.com/sitemap.xml" },
  },
  "PATCH /api/projects/:cuid/sitemaps/:sitemapCuid": {
    body: { state: "active" },
  },
  "POST /api/projects/:cuid/tracked-keywords/:id/page-comparisons": {
    body: {
      ownUrl: "https://example.com/a",
      rivalUrls: ["https://example.org/b"],
    },
  },
  "PATCH /api/projects/:cuid/url-inspections/settings": {
    body: { recheck: true },
  },
  "GET /api/projects/:cuid/analytics/unmatched": {
    query: { startDate: date, endDate: date },
  },
  "GET /api/projects/:cuid/page-facts": {
    query: { url: "https://example.com/" },
  },
  "GET /api/projects/:cuid/performance/daily-details": { query: { date } },
  "GET /api/projects/:cuid/research/searches": { query: { kind: "keywords" } },
  "GET /api/projects/:cuid/search-console/changes": {
    query: { dimension: "query" },
  },
  "GET /api/projects/:cuid/search-console/opportunities/query": {
    query: { query: "x" },
  },
  "GET /api/projects/:cuid/search-console/opportunities/serp-keyword": {
    query: { keyword: "x" },
  },
  "GET /api/projects/:cuid/website-check/history": {
    query: { url: "https://example.com/" },
  },
  "GET /api/projects/:cuid/website-check/page": {
    query: { url: "https://example.com/" },
  },
};
