/**
 * Which capability each project route asks for (RANKH-81). The registry is
 * written by hand and checked twice:
 *
 *  - `server/test/__tests__/route-capabilities.test.ts` (unit) fails when a
 *    route file under server/api/projects has no entry here, or an entry has no
 *    file. A new route cannot ship without a decision.
 *  - `server/api/projects/__tests__/route-access-matrix.itest.ts` calls every
 *    route as owner, editor, viewer, stranger, removed member and signed-out
 *    visitor, and fails when the first project door the route reaches asks for
 *    another capability than the one written here, or answers a role wrongly.
 *
 * Lives in server/test and not next to the matrix because the unit project
 * collects every file under a `__tests__` directory as a test file.
 */
import type { Capability } from "~~/shared/utils/project-capabilities";
import type { TeamCapability } from "~~/shared/utils/team-capabilities";

/** A request that gets past the route's own validation to its project door. */
export type RouteProbe = {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
};

export type RouteAccess =
  | { capability: Capability }
  /** A route of one team (`requireTeamAccess`). */
  | { capability: TeamCapability }
  /** No project or team in the path: the route lists or creates them for a user. */
  | { capability: "none"; reason: string };

export type RouteKey =
  `${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /api/${string}`;

const METHOD = /\.(get|post|put|patch|delete)\.ts$/;

/** `server/api/projects/[cuid]/overview.get.ts` -> `GET /api/projects/:cuid/overview`. */
export function routeKeyFromFile(file: string): RouteKey {
  const match = METHOD.exec(file);
  if (!match) throw new Error(`Not a route file: ${file}`);
  const path = file
    .replace(/^.*?server\/api\//, "")
    .replace(METHOD, "")
    .replace(/\/index$/, "")
    .replace(/\[([^\]]+)\]/g, ":$1");
  return `${match[1]!.toUpperCase()} /api/${path}` as RouteKey;
}

const r = (capability: Capability): RouteAccess => ({ capability });
const t = (capability: TeamCapability): RouteAccess => ({ capability });
const none = (reason: string): RouteAccess => ({ capability: "none", reason });

export const ROUTE_CAPABILITIES: Record<string, RouteAccess> = {
  "DELETE /api/projects/:cuid": r("project.delete"),
  "DELETE /api/projects/:cuid/analytics-connect": r("google.connect"),
  "DELETE /api/projects/:cuid/audit/runs/:runCuid": r("project.write"),
  "DELETE /api/projects/:cuid/bing/connect": r("google.connect"),
  "DELETE /api/projects/:cuid/competitors/:id": r("project.write"),
  "DELETE /api/projects/:cuid/groups/:groupId": r("project.write"),
  "DELETE /api/projects/:cuid/gsc-connect": r("google.connect"),
  "DELETE /api/projects/:cuid/indexnow/key": r("project.write"),
  "DELETE /api/projects/:cuid/keyword-tags/:tagId": r("project.write"),
  "DELETE /api/projects/:cuid/page-groups/:groupId": r("project.write"),
  "DELETE /api/projects/:cuid/pages/:slug/target": r("project.write"),
  "DELETE /api/projects/:cuid/queries/:query/target-page": r("project.write"),
  "DELETE /api/projects/:cuid/research/searches/:searchCuid":
    r("project.write"),
  "DELETE /api/projects/:cuid/tracked-keyword-groups/:groupId":
    r("project.write"),
  "GET /api/projects": none(
    "Lists the projects the caller is a member of; no single project.",
  ),
  "GET /api/projects/:cuid/ai-visibility/cost-preview": r("project.read"),
  "GET /api/projects/:cuid/ai-visibility/questions": r("project.read"),
  "GET /api/projects/:cuid/ai-visibility/questions/:questionCuid":
    r("project.read"),
  "GET /api/projects/:cuid/ai-visibility/results": r("project.read"),
  "GET /api/projects/:cuid/ai-visibility/settings": r("project.read"),
  "POST /api/projects/:cuid/ai-visibility/confirm": r("project.spend"),
  "POST /api/projects/:cuid/ai-visibility/questions": r("project.spend"),
  "PUT /api/projects/:cuid/ai-visibility/settings": r("project.spend"),
  "PATCH /api/projects/:cuid/ai-visibility/questions/:questionCuid":
    r("project.write"),
  "DELETE /api/projects/:cuid/ai-visibility/questions/:questionCuid":
    r("project.write"),
  "GET /api/projects/:cuid/analytics/events": r("project.read"),
  "GET /api/projects/:cuid/analytics/status": r("project.read"),
  "GET /api/projects/:cuid/analytics/summary": r("project.read"),
  "GET /api/projects/:cuid/analytics/unmatched": r("project.read"),
  "GET /api/projects/:cuid/annotations": r("project.read"),
  "GET /api/projects/:cuid/annotations/timeline": r("project.read"),
  "GET /api/projects/:cuid/audit/runs": r("project.read"),
  "GET /api/projects/:cuid/audit/runs/:runCuid": r("project.read"),
  "GET /api/projects/:cuid/audit/runs/:runCuid/findings": r("project.read"),
  "GET /api/projects/:cuid/audit/runs/:runCuid/findings/:checkId":
    r("project.read"),
  "GET /api/projects/:cuid/audit/runs/:runCuid/lighthouse": r("project.read"),
  "GET /api/projects/:cuid/audit/runs/:runCuid/lighthouse/export":
    r("project.read"),
  "GET /api/projects/:cuid/audit/runs/:runCuid/pages": r("project.read"),
  "GET /api/projects/:cuid/audit/schedule": r("project.read"),
  "GET /api/projects/:cuid/backlinks/archive": r("project.read"),
  "GET /api/projects/:cuid/bing/crawl": r("project.read"),
  "GET /api/projects/:cuid/bing/crawl-issues": r("project.read"),
  "GET /api/projects/:cuid/bing/groups": r("project.read"),
  "GET /api/projects/:cuid/bing/link-counts": r("project.read"),
  "GET /api/projects/:cuid/bing/overview": r("project.read"),
  "GET /api/projects/:cuid/bing/page": r("project.read"),
  "GET /api/projects/:cuid/bing/pages": r("project.read"),
  "GET /api/projects/:cuid/bing/queries": r("project.read"),
  "GET /api/projects/:cuid/bing/query": r("project.read"),
  "GET /api/projects/:cuid/bing/quota": r("project.read"),
  "GET /api/projects/:cuid/bing/status": r("project.read"),
  "GET /api/projects/:cuid/bing/submissions": r("project.read"),
  "GET /api/projects/:cuid/bing/sync-overview": r("project.read"),
  "GET /api/projects/:cuid/bing/url-links": r("project.read"),
  "GET /api/projects/:cuid/brand-rules": r("project.read"),
  "GET /api/projects/:cuid/competitors": r("project.read"),
  "GET /api/projects/:cuid/competitors/:id/detail": r("project.read"),
  "GET /api/projects/:cuid/competitors/board": r("project.read"),
  "GET /api/projects/:cuid/competitors/suggestions": r("project.read"),
  "GET /api/projects/:cuid/cwv": r("project.read"),
  "GET /api/projects/:cuid/data-freshness": r("project.read"),
  "GET /api/projects/:cuid/domain-metrics/comparison": r("project.read"),
  "GET /api/projects/:cuid/domain-metrics/watch": r("project.read"),
  "GET /api/projects/:cuid/events": r("project.read"),
  "GET /api/projects/:cuid/google-business-name": r("project.read"),
  "GET /api/projects/:cuid/groups": r("project.read"),
  "GET /api/projects/:cuid/groups/:groupId": r("project.read"),
  "GET /api/projects/:cuid/groups/suggestions": r("project.read"),
  "GET /api/invitations/:token": none(
    "The invitation token in the path is the credential; there is no project to check.",
  ),
  "POST /api/invitations/accept": none(
    "The invitation token in the body is the credential; the account's address must match the invitation.",
  ),
  "GET /api/projects/:cuid/indexnow": r("project.read"),
  "GET /api/projects/:cuid/invitations": r("members.manage"),
  "POST /api/projects/:cuid/invitations": r("members.manage"),
  "DELETE /api/projects/:cuid/invitations/:invitationCuid": r("members.manage"),
  "GET /api/projects/:cuid/members": r("project.read"),
  "GET /api/projects/:cuid/share-links": r("share.manage"),
  "POST /api/projects/:cuid/share-links": r("share.manage"),
  "DELETE /api/projects/:cuid/share-links/:linkCuid": r("share.manage"),
  "GET /api/share/:token": none(
    "The share token in the path is the credential; the link row decides what is shown.",
  ),
  "PATCH /api/projects/:cuid/members/:memberCuid": r("members.manage"),
  "DELETE /api/projects/:cuid/members/:memberCuid": r("members.manage"),
  "POST /api/projects/:cuid/leave": r("project.read"),
  "POST /api/projects/:cuid/transfer": r("project.delete"),
  "GET /api/projects/:cuid/mails": r("project.mail"),
  "PUT /api/projects/:cuid/mails": r("project.mail"),
  "GET /api/projects/:cuid/weekly-report": r("project.mail"),
  "PUT /api/projects/:cuid/weekly-report": r("project.mail"),
  "GET /api/projects/:cuid/indexnow/submissions": r("project.read"),
  "GET /api/projects/:cuid/keyword-metrics/refresh": r("project.read"),
  "GET /api/projects/:cuid/keyword-tags": r("project.read"),
  "GET /api/projects/:cuid/measures": r("project.read"),
  "GET /api/projects/:cuid/measures/count": r("project.read"),
  "GET /api/projects/:cuid/milestones": r("project.read"),
  "GET /api/projects/:cuid/movers": r("project.read"),
  "GET /api/projects/:cuid/onpage-events": r("project.read"),
  "GET /api/projects/:cuid/onpage-trend": r("project.read"),
  "GET /api/projects/:cuid/overview": r("project.read"),
  "GET /api/projects/:cuid/own-profiles": r("project.read"),
  "GET /api/projects/:cuid/page-comparisons/:comparisonId": r("project.read"),
  "GET /api/projects/:cuid/page-comparisons/:comparisonId/measures":
    r("project.read"),
  "GET /api/projects/:cuid/page-comparisons/:comparisonId/positions":
    r("project.read"),
  "GET /api/projects/:cuid/page-facts": r("project.read"),
  "GET /api/projects/:cuid/page-groups": r("project.read"),
  "GET /api/projects/:cuid/page-groups/:groupId": r("project.read"),
  "GET /api/projects/:cuid/page-targets": r("project.read"),
  "GET /api/projects/:cuid/pages": r("project.read"),
  "GET /api/projects/:cuid/pages/:slug": r("project.read"),
  "GET /api/projects/:cuid/pages/:slug/lighthouse": r("project.read"),
  "GET /api/projects/:cuid/pages/:slug/lighthouse/export": r("project.read"),
  "GET /api/projects/:cuid/pages/:slug/target": r("project.read"),
  "GET /api/projects/:cuid/pages/options": r("project.read"),
  "GET /api/projects/:cuid/pages/technical": r("project.read"),
  "GET /api/projects/:cuid/performance/daily-details": r("project.read"),
  "GET /api/projects/:cuid/queries": r("project.read"),
  "GET /api/projects/:cuid/queries/:query": r("project.read"),
  "GET /api/projects/:cuid/query-insights": r("project.read"),
  "GET /api/projects/:cuid/rankings": r("project.read"),
  "GET /api/projects/:cuid/recommendations": r("project.read"),
  "GET /api/projects/:cuid/recommendations/count": r("project.read"),
  "GET /api/projects/:cuid/research/competitors/searches/:searchCuid":
    r("project.read"),
  "GET /api/projects/:cuid/research/keyword-gap/searches/:searchCuid":
    r("project.read"),
  "GET /api/projects/:cuid/research/keywords/searches": r("project.read"),
  "GET /api/projects/:cuid/research/keywords/searches/:searchCuid":
    r("project.read"),
  "GET /api/projects/:cuid/research/keywords/seeds": r("project.spend"),
  "GET /api/projects/:cuid/research/questions/searches/:searchCuid":
    r("project.read"),
  "GET /api/projects/:cuid/research/searches": r("project.read"),
  "GET /api/projects/:cuid/saved-keywords": r("project.read"),
  "GET /api/projects/:cuid/search": r("project.read"),
  "GET /api/projects/:cuid/search-console/brand-split": r("project.read"),
  "GET /api/projects/:cuid/search-console/changes": r("project.read"),
  "GET /api/projects/:cuid/search-console/countries": r("project.read"),
  "GET /api/projects/:cuid/search-console/opportunities": r("project.read"),
  "GET /api/projects/:cuid/search-console/opportunities/query":
    r("project.read"),
  "GET /api/projects/:cuid/search-console/opportunities/serp-keyword":
    r("project.read"),
  "GET /api/projects/:cuid/search-console/opportunities/serp-keywords":
    r("project.read"),
  "GET /api/projects/:cuid/search-console/page-opportunities":
    r("project.read"),
  "GET /api/projects/:cuid/search-performance/groups": r("project.read"),
  "GET /api/projects/:cuid/search-performance/groups/:groupId":
    r("project.read"),
  "GET /api/projects/:cuid/search-performance/overview": r("project.read"),
  "GET /api/projects/:cuid/search-performance/pages": r("project.read"),
  "GET /api/projects/:cuid/search-performance/queries": r("project.read"),
  "GET /api/projects/:cuid/serp-blocks": r("project.read"),
  "GET /api/projects/:cuid/serp-cost-estimate": r("project.read"),
  "GET /api/projects/:cuid/serp-defaults": r("project.read"),
  "GET /api/projects/:cuid/serp-previews": r("project.read"),
  "GET /api/projects/:cuid/serp-previews/:previewCuid": r("project.read"),
  "GET /api/projects/:cuid/serp-trend": r("project.read"),
  "GET /api/projects/:cuid/setup-progress": r("project.read"),
  "GET /api/projects/:cuid/sitemaps": r("project.read"),
  "GET /api/projects/:cuid/spend": r("project.read"),
  "GET /api/projects/:cuid/spend-history": r("project.read"),
  "GET /api/projects/:cuid/syncs": r("project.read"),
  "GET /api/projects/:cuid/syncs/events": r("project.read"),
  "GET /api/projects/:cuid/tracked-keyword-groups": r("project.read"),
  "GET /api/projects/:cuid/tracked-keyword-groups/:groupId": r("project.read"),
  "GET /api/projects/:cuid/tracked-keywords": r("project.read"),
  "GET /api/projects/:cuid/tracked-keywords/:id": r("project.read"),
  "GET /api/projects/:cuid/tracked-keywords/:id/history": r("project.read"),
  "GET /api/projects/:cuid/tracked-keywords/:id/page-comparisons":
    r("project.read"),
  "GET /api/projects/:cuid/tracked-keywords/:id/page-comparisons/candidates":
    r("project.read"),
  "GET /api/projects/:cuid/tracked-keywords/:id/snapshot": r("project.read"),
  "GET /api/projects/:cuid/url-inspections": r("project.read"),
  "GET /api/projects/:cuid/url-inspections/quota": r("project.read"),
  "GET /api/projects/:cuid/website-check": r("project.read"),
  "GET /api/projects/:cuid/website-check/checklist": r("project.read"),
  "GET /api/projects/:cuid/website-check/history": r("project.read"),
  "GET /api/projects/:cuid/website-check/list": r("project.read"),
  "GET /api/projects/:cuid/website-check/page": r("project.read"),
  "GET /api/projects/count": none(
    "Counts the caller's projects; no single project.",
  ),
  "PATCH /api/projects/:cuid/indexnow/settings": r("project.write"),
  "PATCH /api/projects/:cuid/keyword-tags/:tagId": r("project.write"),
  "PATCH /api/projects/:cuid/measures/:measureCuid": r("project.write"),
  "PATCH /api/projects/:cuid/queries/:query/target-page": r("project.write"),
  "PATCH /api/projects/:cuid/serp-defaults": r("project.write"),
  "PATCH /api/projects/:cuid/sitemaps/:sitemapCuid": r("project.write"),
  "PATCH /api/projects/:cuid/tracked-keyword-groups/:groupId":
    r("project.write"),
  "PATCH /api/projects/:cuid/tracked-keywords/:id": r("project.write"),
  "PATCH /api/projects/:cuid/url-inspections/settings": r("project.write"),
  "POST /api/projects": none(
    "Creates a project owned by the caller; there is no project to check yet.",
  ),
  "POST /api/projects/:cuid/analytics-connect": r("google.connect"),
  "POST /api/projects/:cuid/analytics/reports/:report": r("project.read"),
  "POST /api/projects/:cuid/annotations": r("project.write"),
  "POST /api/projects/:cuid/audit/runs": r("project.write"),
  "POST /api/projects/:cuid/audit/runs/:runCuid/cancel": r("project.write"),
  "POST /api/projects/:cuid/audit/runs/:runCuid/rerun": r("project.write"),
  "POST /api/projects/:cuid/bing/connect": r("google.connect"),
  "POST /api/projects/:cuid/bing/submissions": r("project.write"),
  "POST /api/projects/:cuid/bing/sync": r("project.write"),
  "POST /api/projects/:cuid/brand-rules/preview": r("project.read"),
  "POST /api/projects/:cuid/competitors": r("project.write"),
  "POST /api/projects/:cuid/competitors/suggestions/:domain/decline":
    r("project.write"),
  "POST /api/projects/:cuid/domain-metrics/comparison": r("project.spend"),
  "POST /api/projects/:cuid/domain-metrics/comparison/estimate":
    r("project.spend"),
  "POST /api/projects/:cuid/domain-metrics/watch/estimate": r("project.spend"),
  "POST /api/projects/:cuid/exports/:table": r("project.read"),
  "POST /api/projects/:cuid/groups": r("project.write"),
  "POST /api/projects/:cuid/gsc-connect": r("google.connect"),
  "POST /api/projects/:cuid/gsc-sync": r("project.write"),
  "POST /api/projects/:cuid/indexnow/key": r("project.write"),
  "POST /api/projects/:cuid/indexnow/submissions": r("project.write"),
  "POST /api/projects/:cuid/indexnow/verify": r("project.write"),
  "POST /api/projects/:cuid/keyword-metrics/estimate": r("project.spend"),
  "POST /api/projects/:cuid/keyword-metrics/refresh": r("project.spend"),
  "POST /api/projects/:cuid/keyword-tags": r("project.write"),
  "POST /api/projects/:cuid/measures": r("project.write"),
  "POST /api/projects/:cuid/page-comparisons/:comparisonId/backlinks":
    r("project.spend"),
  "POST /api/projects/:cuid/page-comparisons/:comparisonId/backlinks/estimate":
    r("project.spend"),
  "POST /api/projects/:cuid/page-groups": r("project.write"),
  "POST /api/projects/:cuid/research/backlinks/estimate": r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/export": r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/history": r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/links": r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/pages": r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/referring-domains":
    r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/reopen": r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/summary": r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/tables/export":
    r("project.spend"),
  "POST /api/projects/:cuid/research/backlinks/tables/reopen":
    r("project.spend"),
  "POST /api/projects/:cuid/research/competitors": r("project.spend"),
  "POST /api/projects/:cuid/research/competitors/add": r("project.write"),
  "POST /api/projects/:cuid/research/competitors/estimate": r("project.spend"),
  "POST /api/projects/:cuid/research/competitors/export": r("project.read"),
  "POST /api/projects/:cuid/research/domain/estimate": r("project.spend"),
  "POST /api/projects/:cuid/research/domain/export": r("project.read"),
  "POST /api/projects/:cuid/research/domain/keywords": r("project.read"),
  "POST /api/projects/:cuid/research/domain/overview": r("project.spend"),
  "POST /api/projects/:cuid/research/domain/pages": r("project.read"),
  "POST /api/projects/:cuid/research/domain/reopen": r("project.read"),
  "POST /api/projects/:cuid/research/keyword-gap": r("project.spend"),
  "POST /api/projects/:cuid/research/keyword-gap/estimate": r("project.spend"),
  "POST /api/projects/:cuid/research/keyword-gap/export": r("project.read"),
  "POST /api/projects/:cuid/research/keywords": r("project.spend"),
  "POST /api/projects/:cuid/research/keywords/estimate": r("project.spend"),
  "POST /api/projects/:cuid/research/keywords/export": r("project.read"),
  "POST /api/projects/:cuid/research/keywords/metrics": r("project.write"),
  "POST /api/projects/:cuid/research/questions": r("project.spend"),
  "POST /api/projects/:cuid/research/questions/estimate": r("project.spend"),
  "POST /api/projects/:cuid/saved-keywords": r("project.write"),
  "POST /api/projects/:cuid/saved-keywords/bulk-delete": r("project.write"),
  "POST /api/projects/:cuid/saved-keywords/bulk-tags": r("project.write"),
  "POST /api/projects/:cuid/saved-keywords/export": r("project.read"),
  "POST /api/projects/:cuid/saved-keywords/import": r("project.spend"),
  "POST /api/projects/:cuid/saved-keywords/import/preview": r("project.read"),
  "POST /api/projects/:cuid/serp-cost-estimate": r("project.spend"),
  "POST /api/projects/:cuid/serp-previews": r("project.spend"),
  "POST /api/projects/:cuid/serp-previews/estimate": r("project.spend"),
  "POST /api/projects/:cuid/setup-progress/dismiss": r("project.read"),
  "POST /api/projects/:cuid/sitemaps": r("project.write"),
  "POST /api/projects/:cuid/sitemaps/:sitemapCuid/refresh": r("project.write"),
  "POST /api/projects/:cuid/tracked-keyword-groups": r("project.write"),
  "POST /api/projects/:cuid/tracked-keywords": r("project.spend"),
  "POST /api/projects/:cuid/tracked-keywords/:id/page-comparisons":
    r("project.spend"),
  "POST /api/projects/:cuid/tracked-keywords/bulk-active": r("project.spend"),
  "POST /api/projects/:cuid/tracked-keywords/bulk-frequency":
    r("project.spend"),
  "POST /api/projects/:cuid/tracked-keywords/bulk-group": r("project.write"),
  "POST /api/projects/:cuid/tracked-keywords/bulk-target-page":
    r("project.write"),
  "POST /api/projects/:cuid/url-inspections": r("project.write"),
  "PUT /api/projects/:cuid/annotations/:annotationCuid": r("project.write"),
  "PUT /api/projects/:cuid/audit/schedule": r("project.write"),
  "PUT /api/projects/:cuid/backlinks/archive": r("project.spend"),
  "PUT /api/projects/:cuid/brand-rules": r("project.write"),
  "PUT /api/projects/:cuid/domain-metrics/watch": r("project.spend"),
  "PUT /api/projects/:cuid/google-business-name": r("project.write"),
  "PUT /api/projects/:cuid/groups/:groupId": r("project.write"),
  "PUT /api/projects/:cuid/own-profiles": r("project.write"),
  "PUT /api/projects/:cuid/page-groups/:groupId": r("project.write"),
  "PUT /api/projects/:cuid/pages/:slug/target": r("project.write"),
  "PUT /api/projects/:cuid/website-check/checklist": r("project.write"),
  "GET /api/teams": none(
    "Lists the teams the caller owns or is in; no single team.",
  ),
  "POST /api/teams": none(
    "Creates a team owned by the caller; there is no team to check yet.",
  ),
  "GET /api/teams/:teamCuid": t("team.read"),
  "PATCH /api/teams/:teamCuid": t("team.manage"),
  "DELETE /api/teams/:teamCuid": t("team.manage"),
  "GET /api/teams/:teamCuid/members": t("team.read"),
  "PATCH /api/teams/:teamCuid/members/:memberCuid": t("team.manage"),
  "DELETE /api/teams/:teamCuid/members/:memberCuid": t("team.manage"),
  "POST /api/teams/:teamCuid/leave": t("team.read"),
  "GET /api/teams/:teamCuid/invitations": t("team.manage"),
  "POST /api/teams/:teamCuid/invitations": t("team.manage"),
  "DELETE /api/teams/:teamCuid/invitations/:invitationCuid": t("team.manage"),
  "POST /api/teams/:teamCuid/properties": t("team.manage"),
  "POST /api/teams/:teamCuid/properties/remove": t("team.manage"),
};
