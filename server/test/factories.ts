import { inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  auditFindings,
  bingConnections,
  bingCrawlDaily,
  bingPageWeekly,
  bingQueryWeekly,
  bingTrafficDaily,
  projectBingSites,
  auditRuns,
  cwvRuns,
  dataforseoLanguages,
  dataforseoLocations,
  gscConnections,
  gscDaily,
  onpageDaily,
  gscDailyCountry,
  gscDailyPage,
  gscDailyPageCountry,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  keywordGroupRules,
  keywordGroups,
  keywordQueries,
  keywordSearchVolume,
  mcpOauthConsents,
  mcpProjectContexts,
  pageComparisonPages,
  pageComparisons,
  pageGroupRules,
  pageGroups,
  pages,
  pageStateEvents,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
  projectGscProperties,
  projectInvitations,
  projectMembers,
  projectShareLinks,
  teamMembers,
  teams,
  projects,
  researchSearches,
  serpKeywords,
  serpRankings,
  sitemapFetchEvents,
  sitemapUrlMembershipEvents,
  syncEvents,
  trackedCompetitorDeclines,
  trackedCompetitors,
  trackedKeywordGroupRules,
  trackedKeywordGroups,
  trackedKeywords,
  unassignedKeywordDaily,
  unassignedKeywordPageDaily,
  user,
  workerTaskEvents,
} from "#server/db/schema.postgres";

/** Pinned clock. Every fixture date is expressed relative to this instant. */
export const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

let sequence = 0;
const nextSuffix = () => String(++sequence).padStart(4, "0");

export function resetFactorySequence() {
  sequence = 0;
}

export async function makeUser(
  overrides: { id?: string; email?: string; name?: string } = {},
) {
  const suffix = nextSuffix();
  const id = overrides.id ?? `test-user-${suffix}`;

  await db
    .insert(user)
    .values({
      id,
      name: overrides.name ?? `Test User ${suffix}`,
      email: overrides.email ?? `test-user-${suffix}@example.com`,
      emailVerified: true,
    })
    .onConflictDoNothing();

  return { id };
}

export async function makeProject(input: {
  userId: string;
  cuid?: string;
  name?: string;
  rootUrl?: string;
  renderingMode?: string;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(projects)
    .values({
      cuid: input.cuid ?? `test-project-${suffix}`,
      userId: input.userId,
      name: input.name ?? `Test Project ${suffix}`,
      rootUrl: input.rootUrl ?? "https://example.com",
      ...(input.renderingMode !== undefined
        ? { renderingMode: input.renderingMode }
        : {}),
    })
    .returning({ id: projects.id, cuid: projects.cuid });

  return row!;
}

/** A person besides the owner who works in a project. */
export async function makeProjectMember(input: {
  projectId: number;
  userId: string;
  role: "editor" | "viewer";
  invitedBy?: string;
}) {
  const [row] = await db
    .insert(projectMembers)
    .values({
      projectId: input.projectId,
      userId: input.userId,
      role: input.role,
      invitedBy: input.invitedBy ?? null,
    })
    .returning({ id: projectMembers.id, cuid: projectMembers.cuid });
  return row!;
}

/** A share link as the service would store it; `tokenSha256` stands in for the hash. */
export async function makeProjectShareLink(input: {
  projectId: number;
  view?: "serp_keyword" | "serp_group" | "serp_overview" | "project";
  /** All three for a project link unless named; null otherwise. */
  areas?: ("search_performance" | "serp_tracking" | "onpage")[] | null;
  trackedKeywordId?: number | null;
  trackedKeywordGroupId?: number | null;
  periodDays?: 28 | 90 | 365;
  locale?: "de" | "en";
  tokenSha256?: string;
  expiresAt?: Date | null;
  revokedAt?: Date | null;
  lastAccessedAt?: Date | null;
  createdAt?: Date;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(projectShareLinks)
    .values({
      projectId: input.projectId,
      view: input.view ?? "serp_overview",
      areas:
        input.areas !== undefined
          ? input.areas
          : input.view === "project"
            ? ["search_performance", "serp_tracking", "onpage"]
            : null,
      trackedKeywordId: input.trackedKeywordId ?? null,
      trackedKeywordGroupId: input.trackedKeywordGroupId ?? null,
      periodDays: input.periodDays ?? 28,
      locale: input.locale ?? "de",
      tokenSha256: input.tokenSha256 ?? `test-share-hash-${suffix}`,
      expiresAt: input.expiresAt ?? null,
      revokedAt: input.revokedAt ?? null,
      lastAccessedAt: input.lastAccessedAt ?? null,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    })
    .returning();
  return row!;
}

/** A team of `userId`; `projectIds` are put into it, as stage 2 will do. */
export async function makeTeam(input: {
  userId: string;
  projectIds?: number[];
}) {
  const [row] = await db
    .insert(teams)
    .values({ userId: input.userId, name: `Test Team ${nextSuffix()}` })
    .returning({ id: teams.id, cuid: teams.cuid });
  if (input.projectIds?.length) {
    await db
      .update(projects)
      .set({ teamId: row!.id })
      .where(inArray(projects.id, input.projectIds));
  }
  return row!;
}

/** A person in a team besides its owner. */
export async function makeTeamMember(input: {
  teamId: number;
  userId: string;
  role: "editor" | "viewer";
}) {
  const [row] = await db
    .insert(teamMembers)
    .values(input)
    .returning({ id: teamMembers.id, cuid: teamMembers.cuid });
  return row!;
}

/** An invitation as the invite service would store it; `tokenSha256` stands in for the hash. */
export async function makeProjectInvitation(input: {
  projectId: number;
  email: string;
  role?: "editor" | "viewer";
  tokenSha256?: string;
  expiresAt?: Date;
  usedAt?: Date | null;
  revokedAt?: Date | null;
  invitedBy?: string;
}) {
  const [row] = await db
    .insert(projectInvitations)
    .values({
      projectId: input.projectId,
      email: input.email.toLowerCase(),
      role: input.role ?? "viewer",
      tokenSha256:
        input.tokenSha256 ??
        `hash-${Math.random().toString(36).slice(2)}${Date.now()}`,
      expiresAt: input.expiresAt ?? new Date(Date.now() + 7 * 86_400_000),
      usedAt: input.usedAt ?? null,
      revokedAt: input.revokedAt ?? null,
      invitedBy: input.invitedBy ?? null,
    })
    .returning({ id: projectInvitations.id });
  return row!;
}

export async function makeGscProperty(input: {
  projectId: number;
  userId?: string;
  propertyUrl?: string;
  propertyType?: string;
  lastSyncAt?: Date | null;
  lastSyncStatus?: string | null;
}) {
  const suffix = nextSuffix();

  let connectionId: number | null = null;
  if (input.userId) {
    const [connection] = await db
      .insert(gscConnections)
      .values({
        cuid: `test-conn-${suffix}`,
        userId: input.userId,
        googleAccountEmail: `gsc-${suffix}@example.com`,
        accessTokenEncrypted: "test-access",
        refreshTokenEncrypted: "test-refresh",
        scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
        expiresAt: new Date(FIXED_NOW.getTime() + 86_400_000),
      })
      .returning({ id: gscConnections.id });
    connectionId = connection!.id;
  }

  const [row] = await db
    .insert(projectGscProperties)
    .values({
      cuid: `test-property-${suffix}`,
      projectId: input.projectId,
      gscConnectionId: connectionId,
      propertyUrl: input.propertyUrl ?? "sc-domain:example.com",
      propertyType: input.propertyType ?? "domain",
      lastSyncAt: input.lastSyncAt ?? null,
      lastSyncStatus: input.lastSyncStatus ?? null,
    })
    .returning({
      id: projectGscProperties.id,
      cuid: projectGscProperties.cuid,
    });

  return row!;
}

export async function makeDaily(input: {
  propertyId: number;
  date: string;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  fetchedAt?: Date;
}) {
  await db
    .insert(gscDaily)
    .values({
      projectGscPropertyId: input.propertyId,
      date: input.date,
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? 0,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makeOnpageDaily(input: {
  projectId: number;
  validForDate: string;
  http4xx?: number;
  http5xx?: number;
  cwvGood?: number;
  cwvTotal?: number;
  sitemapMissing?: number;
}) {
  await db
    .insert(onpageDaily)
    .values({
      projectId: input.projectId,
      validForDate: input.validForDate,
      http4xx: input.http4xx ?? 0,
      http5xx: input.http5xx ?? 0,
      cwvGood: input.cwvGood ?? 0,
      cwvTotal: input.cwvTotal ?? 0,
      sitemapMissing: input.sitemapMissing ?? 0,
    })
    .onConflictDoNothing();
}

export async function makeDailyQuery(input: {
  propertyId: number;
  date: string;
  query: string;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  fetchedAt?: Date;
}) {
  await db
    .insert(gscDailyQuery)
    .values({
      projectGscPropertyId: input.propertyId,
      date: input.date,
      query: input.query,
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? 0,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makeDailyPage(input: {
  propertyId: number;
  date: string;
  pageUrl: string;
  pageId?: number | null;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  fetchedAt?: Date;
}) {
  await db
    .insert(gscDailyPage)
    .values({
      projectGscPropertyId: input.propertyId,
      date: input.date,
      pageUrl: input.pageUrl,
      pageId: input.pageId ?? null,
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? 0,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makeDailyCountry(input: {
  propertyId: number;
  date: string;
  country?: string;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  fetchedAt?: Date;
}) {
  await db
    .insert(gscDailyCountry)
    .values({
      projectGscPropertyId: input.propertyId,
      date: input.date,
      country: input.country ?? "usa",
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? 0,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makeDailyQueryCountry(input: {
  propertyId: number;
  date: string;
  query: string;
  country?: string;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  fetchedAt?: Date;
}) {
  await db
    .insert(gscDailyQueryCountry)
    .values({
      projectGscPropertyId: input.propertyId,
      date: input.date,
      query: input.query,
      country: input.country ?? "usa",
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? 0,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makeDailyPageCountry(input: {
  propertyId: number;
  date: string;
  pageUrl: string;
  pageId?: number | null;
  country?: string;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  fetchedAt?: Date;
}) {
  await db
    .insert(gscDailyPageCountry)
    .values({
      projectGscPropertyId: input.propertyId,
      date: input.date,
      pageUrl: input.pageUrl,
      pageId: input.pageId ?? null,
      country: input.country ?? "usa",
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? 0,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makeDailyQueryPage(input: {
  propertyId: number;
  date: string;
  query: string;
  pageUrl: string;
  pageId?: number | null;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  fetchedAt?: Date;
}) {
  await db
    .insert(gscDailyQueryPage)
    .values({
      projectGscPropertyId: input.propertyId,
      date: input.date,
      query: input.query,
      pageUrl: input.pageUrl,
      pageId: input.pageId ?? null,
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? 0,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makeUnassignedKeywordDaily(input: {
  projectId: number;
  propertyId: number;
  date: string;
  country?: string;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number | null;
  calculatedAt?: Date;
}) {
  await db
    .insert(unassignedKeywordDaily)
    .values({
      projectId: input.projectId,
      projectGscPropertyId: input.propertyId,
      date: input.date,
      country: input.country ?? "all",
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? null,
      calculatedAt: input.calculatedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makeUnassignedKeywordPageDaily(input: {
  projectId: number;
  propertyId: number;
  date: string;
  pageUrl: string;
  pageId?: number | null;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number | null;
  calculatedAt?: Date;
}) {
  await db
    .insert(unassignedKeywordPageDaily)
    .values({
      projectId: input.projectId,
      projectGscPropertyId: input.propertyId,
      date: input.date,
      pageUrl: input.pageUrl,
      pageId: input.pageId ?? null,
      clicks: input.clicks ?? 0,
      impressions: input.impressions ?? 0,
      ctr: input.ctr ?? 0,
      position: input.position ?? null,
      calculatedAt: input.calculatedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

export async function makePage(input: {
  projectId: number;
  cuid?: string;
  url: string;
  title?: string | null;
  firstSeenDate?: string | null;
  lastSeenDate?: string | null;
  renderingMode?: string | null;
  statusCode?: number | null;
  canonicalUrl?: string | null;
  metaRobots?: string | null;
  robotsBlocked?: boolean | null;
  lastStatusCheckAt?: Date | null;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(pages)
    .values({
      projectId: input.projectId,
      cuid: input.cuid ?? `test-page-${suffix}`,
      url: input.url,
      title: input.title ?? null,
      firstSeenDate: input.firstSeenDate ?? null,
      lastSeenDate: input.lastSeenDate ?? null,
      renderingMode: input.renderingMode ?? null,
      statusCode: input.statusCode ?? null,
      canonicalUrl: input.canonicalUrl ?? null,
      metaRobots: input.metaRobots ?? null,
      robotsBlocked: input.robotsBlocked ?? null,
      lastStatusCheckAt: input.lastStatusCheckAt ?? null,
    })
    .returning();

  return row!;
}

export async function makeKeywordQuery(input: {
  projectId: number;
  cuid?: string;
  query: string;
  normalizedQuery: string;
  firstSeenDate?: string | null;
  lastSeenDate?: string | null;
  targetPageId?: number | null;
  targetPageUrl?: string | null;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(keywordQueries)
    .values({
      projectId: input.projectId,
      cuid: input.cuid ?? `test-keyword-query-${suffix}`,
      query: input.query,
      normalizedQuery: input.normalizedQuery,
      firstSeenDate: input.firstSeenDate ?? null,
      lastSeenDate: input.lastSeenDate ?? null,
      targetPageId: input.targetPageId ?? null,
      targetPageUrl: input.targetPageUrl ?? null,
    })
    .returning();

  return row!;
}

export async function makePageStateEvent(input: {
  pageId: number;
  projectId: number;
  capturedAt?: Date;
  statusCode?: number | null;
  redirectChain?: unknown;
  finalUrl?: string | null;
  canonicalUrl?: string | null;
  metaRobots?: string | null;
  robotsBlocked?: boolean | null;
  errorMessage?: string | null;
  xRobotsTag?: string | null;
  redirectCount?: number | null;
  title?: string | null;
  wordCount?: number | null;
  responseTimeMs?: number | null;
  metaDescription?: string | null;
  h1Texts?: string[] | null;
  contentHash?: string | null;
  imagesMissingAlt?: number | null;
  mainWordCount?: number | null;
  contentInternalLinkCount?: number | null;
  frameHash?: string | null;
  frameInternalLinkCount?: number | null;
  extractionVersion?: number | null;
  headingSequence?: string | null;
  h1Count?: number | null;
  imageCount?: number | null;
  canonicalHeader?: string | null;
  internalLinkCount?: number | null;
  externalLinkCount?: number | null;
  htmlTruncated?: boolean | null;
  contentType?: string | null;
  contentBytes?: number | null;
}) {
  await db.insert(pageStateEvents).values({
    pageId: input.pageId,
    projectId: input.projectId,
    capturedAt: input.capturedAt ?? FIXED_NOW,
    statusCode: input.statusCode ?? null,
    redirectChain: input.redirectChain ?? null,
    finalUrl: input.finalUrl ?? null,
    canonicalUrl: input.canonicalUrl ?? null,
    metaRobots: input.metaRobots ?? null,
    robotsBlocked: input.robotsBlocked ?? null,
    errorMessage: input.errorMessage ?? null,
    xRobotsTag: input.xRobotsTag ?? null,
    redirectCount: input.redirectCount ?? null,
    title: input.title ?? null,
    wordCount: input.wordCount ?? null,
    responseTimeMs: input.responseTimeMs ?? null,
    metaDescription: input.metaDescription ?? null,
    h1Texts: input.h1Texts ?? null,
    contentHash: input.contentHash ?? null,
    imagesMissingAlt: input.imagesMissingAlt ?? null,
    mainWordCount: input.mainWordCount ?? null,
    contentInternalLinkCount: input.contentInternalLinkCount ?? null,
    frameHash: input.frameHash ?? null,
    frameInternalLinkCount: input.frameInternalLinkCount ?? null,
    extractionVersion: input.extractionVersion ?? null,
    headingSequence: input.headingSequence ?? null,
    h1Count: input.h1Count ?? null,
    imageCount: input.imageCount ?? null,
    canonicalHeader: input.canonicalHeader ?? null,
    internalLinkCount: input.internalLinkCount ?? null,
    externalLinkCount: input.externalLinkCount ?? null,
    htmlTruncated: input.htmlTruncated ?? null,
    contentType: input.contentType ?? null,
    contentBytes: input.contentBytes ?? null,
  });
}

/** Core Web Vitals run: notNull FK to both `pages` and `projects`. */
export async function makeCwvRun(input: {
  pageId: number;
  projectId: number;
  capturedAt?: Date;
  device?: string;
  lcp?: number | null;
  fid?: number | null;
  inp?: number | null;
  cls?: number | null;
  fcp?: number | null;
  performanceScore?: number | null;
  accessibilityScore?: number | null;
  bestPracticesScore?: number | null;
  seoScore?: number | null;
  errorMessage?: string | null;
  ttfb?: number | null;
  speedIndex?: number | null;
  tbt?: number | null;
  tti?: number | null;
  lighthouseVersion?: string | null;
  runDurationMs?: number | null;
}) {
  const [row] = await db
    .insert(cwvRuns)
    .values({
      pageId: input.pageId,
      projectId: input.projectId,
      capturedAt: input.capturedAt ?? FIXED_NOW,
      device: input.device ?? "mobile",
      lcp: input.lcp ?? null,
      fid: input.fid ?? null,
      inp: input.inp ?? null,
      cls: input.cls ?? null,
      fcp: input.fcp ?? null,
      performanceScore: input.performanceScore ?? null,
      accessibilityScore: input.accessibilityScore ?? null,
      bestPracticesScore: input.bestPracticesScore ?? null,
      seoScore: input.seoScore ?? null,
      errorMessage: input.errorMessage ?? null,
      ttfb: input.ttfb ?? null,
      speedIndex: input.speedIndex ?? null,
      tbt: input.tbt ?? null,
      tti: input.tti ?? null,
      lighthouseVersion: input.lighthouseVersion ?? null,
      runDurationMs: input.runDurationMs ?? null,
    })
    .returning();

  return row!;
}

export async function makeResearchSearch(input: {
  projectId: number;
  userId?: string | null;
  cuid?: string;
  kind: string;
  params: unknown;
  paramsHash?: string;
  label?: string;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(researchSearches)
    .values({
      projectId: input.projectId,
      userId: input.userId ?? null,
      cuid: input.cuid ?? `test-research-search-${suffix}`,
      kind: input.kind,
      params: input.params,
      paramsHash: input.paramsHash ?? `test-hash-${suffix}`,
      label: input.label ?? `Test search ${suffix}`,
    })
    .returning();
  return row!;
}

export async function makeAnnotation(input: {
  projectId: number;
  userId: string;
  cuid?: string;
  date: string;
  note?: string;
  kind?: string;
  status?: string | null;
  priority?: string | null;
  evidence?: unknown;
  createdByClientId?: string | null;
  idempotencyKey?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(performanceAnnotations)
    .values({
      projectId: input.projectId,
      userId: input.userId,
      cuid: input.cuid ?? `test-annotation-${suffix}`,
      date: input.date,
      note: input.note ?? `Test annotation ${suffix}`,
      kind: input.kind ?? "note",
      status: input.status ?? null,
      priority: input.priority ?? null,
      evidence: input.evidence ?? null,
      createdByClientId: input.createdByClientId ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      createdAt: input.createdAt ?? FIXED_NOW,
      updatedAt: input.updatedAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

export async function makeAnnotationKeywordLink(input: {
  annotationId: number;
  keyword: string;
}) {
  await db
    .insert(performanceAnnotationKeywords)
    .values({ annotationId: input.annotationId, keyword: input.keyword });
}

export async function makeAnnotationPageLink(input: {
  annotationId: number;
  page: string;
}) {
  await db
    .insert(performanceAnnotationPages)
    .values({ annotationId: input.annotationId, page: input.page });
}

export async function makeSyncEvent(input: {
  projectId: number;
  projectGscPropertyId?: number | null;
  syncJobId?: number | null;
  type?: string;
  title?: string;
  detail?: string | null;
  metadata?: unknown;
  createdAt?: Date;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(syncEvents)
    .values({
      projectId: input.projectId,
      projectGscPropertyId: input.projectGscPropertyId ?? null,
      syncJobId: input.syncJobId ?? null,
      type: input.type ?? "sync",
      title: input.title ?? `Test sync event ${suffix}`,
      detail: input.detail ?? null,
      metadata: input.metadata ?? null,
      createdAt: input.createdAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

export async function makeMcpProjectContext(input: {
  projectId: number;
  userId: string;
  cuid?: string;
  contextKey: string;
  content?: string;
  contentType?: string;
  sourceClientId?: string;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(mcpProjectContexts)
    .values({
      projectId: input.projectId,
      userId: input.userId,
      cuid: input.cuid ?? `test-mcp-context-${suffix}`,
      contextKey: input.contextKey,
      content: input.content ?? `Test context ${suffix}`,
      contentType: input.contentType ?? "text/markdown",
      sourceClientId: input.sourceClientId ?? `test-client-${suffix}`,
    })
    .returning();

  return row!;
}

export async function makeSitemapUrlMembershipEvent(input: {
  projectId: number;
  sitemapId: string;
  pageUrl: string;
  capturedAt?: Date;
  event?: string;
}) {
  await db.insert(sitemapUrlMembershipEvents).values({
    projectId: input.projectId,
    sitemapId: input.sitemapId,
    pageUrl: input.pageUrl,
    capturedAt: input.capturedAt ?? FIXED_NOW,
    event: input.event ?? "added",
  });
}

/**
 * Shared SERP technical unit (server/utils/serp-keywords.ts's
 * findOrCreateSerpKeyword target). Not project-scoped — callers pass an
 * already-normalized keyword, matching the production write path rather than
 * recomputing normalization here.
 */
export async function makeSerpKeyword(input: {
  keyword: string;
  normalizedKeyword: string;
  cuid?: string;
  locationCode?: number;
  languageCode?: string;
  device?: string;
  fetchFrequency?: string;
  active?: boolean;
  lastEnqueuedAt?: Date | null;
  lastMeasuredAt?: Date | null;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(serpKeywords)
    .values({
      cuid: input.cuid ?? `test-serp-keyword-${suffix}`,
      keyword: input.keyword,
      normalizedKeyword: input.normalizedKeyword,
      locationCode: input.locationCode ?? 2276,
      languageCode: input.languageCode ?? "de",
      device: input.device ?? "desktop",
      fetchFrequency: input.fetchFrequency ?? "medium",
      active: input.active ?? true,
      lastEnqueuedAt: input.lastEnqueuedAt ?? null,
      lastMeasuredAt: input.lastMeasuredAt ?? null,
    })
    .returning();

  return row!;
}

/** T1 raw hypertable row: the measured top-100 for one serp_keywords unit on one day. */
export async function makeSerpRanking(input: {
  serpKeywordId: number;
  date: string;
  items: Array<{ rank: number; url: string; domain: string; title: string }>;
  features?: string[];
  featureItems?: unknown[];
  topDomain?: string | null;
  topDomainRank?: number | null;
  resultCount?: number;
  providerTaskId?: string | null;
  rawStorageKey?: string | null;
  fetchedAt?: Date;
}) {
  await db
    .insert(serpRankings)
    .values({
      serpKeywordId: input.serpKeywordId,
      date: input.date,
      topDomain: input.topDomain ?? null,
      topDomainRank: input.topDomainRank ?? null,
      items: input.items,
      features: input.features ?? [],
      featureItems: input.featureItems ?? [],
      resultCount: input.resultCount ?? input.items.length,
      providerTaskId: input.providerTaskId ?? null,
      rawStorageKey: input.rawStorageKey ?? null,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

/** Project-scoped keyword the user chose to track (references a serp_keywords unit). */
export async function makeTrackedKeyword(input: {
  projectId: number;
  serpKeywordId: number;
  keyword: string;
  normalizedKeyword: string;
  cuid?: string;
  source?: string;
  targetPageId?: number | null;
  targetPageUrl?: string | null;
  groupId?: number | null;
  active?: boolean;
  fetchFrequency?: string;
  activatedAt?: Date;
  createdAt?: Date;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(trackedKeywords)
    .values({
      cuid: input.cuid ?? `test-tracked-keyword-${suffix}`,
      projectId: input.projectId,
      serpKeywordId: input.serpKeywordId,
      keyword: input.keyword,
      normalizedKeyword: input.normalizedKeyword,
      source: input.source ?? "manual",
      targetPageId: input.targetPageId ?? null,
      targetPageUrl: input.targetPageUrl ?? null,
      groupId: input.groupId ?? null,
      active: input.active ?? true,
      fetchFrequency: input.fetchFrequency ?? "medium",
      ...(input.activatedAt !== undefined
        ? { activatedAt: input.activatedAt }
        : {}),
      createdAt: input.createdAt ?? FIXED_NOW,
      updatedAt: input.createdAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

/**
 * A unit that some project actively tracks: the only kind the planners
 * measure. Creates the unit, an owner, a project and one tracking of it
 * (`trackingActive: false` makes that tracking paused).
 */
export async function makeMeasurableSerpKeyword(
  input: Parameters<typeof makeSerpKeyword>[0] & {
    trackingActive?: boolean;
    activatedAt?: Date;
  },
) {
  const { trackingActive, activatedAt, ...unitInput } = input;
  const unit = await makeSerpKeyword(unitInput);
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: input.keyword,
    normalizedKeyword: input.normalizedKeyword,
    active: trackingActive ?? true,
    ...(activatedAt !== undefined ? { activatedAt } : {}),
  });
  return unit;
}

export async function makeTrackedKeywordGroup(input: {
  projectId: number;
  name: string;
  cuid?: string;
  createdAt?: Date;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(trackedKeywordGroups)
    .values({
      cuid: input.cuid ?? `test-tracked-keyword-group-${suffix}`,
      projectId: input.projectId,
      name: input.name,
      createdAt: input.createdAt ?? FIXED_NOW,
      updatedAt: input.createdAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

export async function makeTrackedKeywordGroupRule(input: {
  groupId: number;
  mode: string;
  term: string;
  normalizedTerm: string;
}) {
  const [row] = await db
    .insert(trackedKeywordGroupRules)
    .values({
      groupId: input.groupId,
      mode: input.mode,
      term: input.term,
      normalizedTerm: input.normalizedTerm,
    })
    .returning();

  return row!;
}

export async function makeTrackedCompetitor(input: {
  projectId: number;
  domain: string;
  label?: string | null;
  cuid?: string;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(trackedCompetitors)
    .values({
      cuid: input.cuid ?? `test-tracked-competitor-${suffix}`,
      projectId: input.projectId,
      domain: input.domain,
      label: input.label ?? null,
    })
    .returning();

  return row!;
}

export async function makeTrackedCompetitorDecline(input: {
  projectId: number;
  domain: string;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(trackedCompetitorDeclines)
    .values({
      cuid: `test-tracked-competitor-decline-${suffix}`,
      projectId: input.projectId,
      domain: input.domain,
    })
    .returning();

  return row!;
}

/** Device-independent search-volume row keyed on (normalizedKeyword, location, language). */
export async function makeKeywordSearchVolume(input: {
  normalizedKeyword: string;
  locationCode?: number;
  languageCode?: string;
  searchVolume?: number | null;
  cpc?: number | null;
  competitionIndex?: number | null;
  monthlySearches?: unknown;
  fetchedAt?: Date;
}) {
  await db
    .insert(keywordSearchVolume)
    .values({
      normalizedKeyword: input.normalizedKeyword,
      locationCode: input.locationCode ?? 2276,
      languageCode: input.languageCode ?? "de",
      searchVolume: input.searchVolume ?? null,
      cpc: input.cpc ?? null,
      competitionIndex: input.competitionIndex ?? null,
      monthlySearches: input.monthlySearches ?? null,
      fetchedAt: input.fetchedAt ?? FIXED_NOW,
    })
    .onConflictDoNothing();
}

/** GSC-query group (topic cluster over `keyword_queries`). */
export async function makeKeywordGroup(input: {
  projectId: number;
  name: string;
  cuid?: string;
  updatedAt?: Date;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(keywordGroups)
    .values({
      cuid: input.cuid ?? `test-keyword-group-${suffix}`,
      projectId: input.projectId,
      name: input.name,
      updatedAt: input.updatedAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

export async function makeKeywordGroupRule(input: {
  groupId: number;
  mode: string;
  term: string;
  normalizedTerm: string;
  updatedAt?: Date;
}) {
  const [row] = await db
    .insert(keywordGroupRules)
    .values({
      groupId: input.groupId,
      mode: input.mode,
      term: input.term,
      normalizedTerm: input.normalizedTerm,
      updatedAt: input.updatedAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

/** Page group (topic cluster over canonical `pages`). */
export async function makePageGroup(input: {
  projectId: number;
  name: string;
  cuid?: string;
  updatedAt?: Date;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(pageGroups)
    .values({
      cuid: input.cuid ?? `test-page-group-${suffix}`,
      projectId: input.projectId,
      name: input.name,
      updatedAt: input.updatedAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

export async function makePageGroupRule(input: {
  groupId: number;
  field: string;
  mode: string;
  term: string;
  normalizedTerm: string;
  updatedAt?: Date;
}) {
  const [row] = await db
    .insert(pageGroupRules)
    .values({
      groupId: input.groupId,
      field: input.field,
      mode: input.mode,
      term: input.term,
      normalizedTerm: input.normalizedTerm,
      updatedAt: input.updatedAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

/**
 * Cached DataForSEO reference-data rows. Added for sub-project 5's
 * languages/locations adapter rewires (server/api/dataforseo/**) — neither
 * table is reachable from any fixture above, so harness.ts's TABLES list
 * carries "dataforseo_locations" and "dataforseo_languages" explicitly (they
 * have no FK back to `projects`/`user` for TRUNCATE ... CASCADE to follow).
 */
export async function makeDataforseoLanguage(input: {
  languageCode: string;
  languageName: string;
}) {
  const [row] = await db
    .insert(dataforseoLanguages)
    .values({
      languageCode: input.languageCode,
      languageName: input.languageName,
    })
    .onConflictDoNothing()
    .returning();

  return row!;
}

export async function makeDataforseoLocation(input: {
  locationCode: number;
  locationName: string;
  locationCodeParent?: number | null;
  countryIsoCode: string;
  locationType: string;
  defaultLanguageCode?: string;
}) {
  const [row] = await db
    .insert(dataforseoLocations)
    .values({
      locationCode: input.locationCode,
      locationName: input.locationName,
      locationCodeParent: input.locationCodeParent ?? null,
      countryIsoCode: input.countryIsoCode,
      locationType: input.locationType,
      defaultLanguageCode: input.defaultLanguageCode ?? "en",
    })
    .onConflictDoNothing()
    .returning();

  return row!;
}

/**
 * Worker task audit-log row. Added for sub-project 5's admin
 * worker-task-events / dataforseo-keywords-tasks adapter rewires. `summary`
 * defaults to null; pass e.g. `{ serpKeywordId, cost, resultCount,
 * providerTaskId }` for the keyword-tasks endpoint's shape.
 */
export async function makeWorkerTaskEvent(input: {
  source?: string;
  eventType?: string;
  taskName?: string;
  queueName?: string | null;
  jobId?: string | null;
  cronExpression?: string | null;
  triggeredBy?: string | null;
  projectId?: number | null;
  projectGscPropertyId?: number | null;
  pageId?: number | null;
  status?: string;
  durationMs?: number | null;
  attempts?: number | null;
  summary?: Record<string, unknown> | null;
  errorMessage?: string | null;
  createdAt?: Date;
}) {
  const [row] = await db
    .insert(workerTaskEvents)
    .values({
      source: input.source ?? "queue",
      eventType: input.eventType ?? "completed",
      taskName: input.taskName ?? "test-task",
      queueName: input.queueName ?? null,
      jobId: input.jobId ?? null,
      cronExpression: input.cronExpression ?? null,
      triggeredBy: input.triggeredBy ?? null,
      projectId: input.projectId ?? null,
      projectGscPropertyId: input.projectGscPropertyId ?? null,
      pageId: input.pageId ?? null,
      status: input.status ?? "success",
      durationMs: input.durationMs ?? null,
      attempts: input.attempts ?? null,
      summary: input.summary ?? null,
      errorMessage: input.errorMessage ?? null,
      createdAt: input.createdAt ?? FIXED_NOW,
    })
    .returning();

  return row!;
}

/**
 * Sitemap fetch-history row. Added for sub-project 5's
 * server/api/projects/[cuid]/sitemaps.get.ts rewire — no fixture above
 * touches `sitemap_fetch_events`.
 */
export async function makeSitemapFetchEvent(input: {
  projectId: number;
  sitemapId: string;
  capturedAt?: Date;
  fetchStatus?: string;
  urlCount?: number | null;
  newUrls?: number | null;
  removedUrls?: number | null;
  errorMessage?: string | null;
}) {
  const [row] = await db
    .insert(sitemapFetchEvents)
    .values({
      projectId: input.projectId,
      sitemapId: input.sitemapId,
      capturedAt: input.capturedAt ?? FIXED_NOW,
      fetchStatus: input.fetchStatus ?? "ok",
      urlCount: input.urlCount ?? null,
      newUrls: input.newUrls ?? null,
      removedUrls: input.removedUrls ?? null,
      errorMessage: input.errorMessage ?? null,
    })
    .returning();

  return row!;
}

/**
 * A user row with explicit `emailVerified`/`locale`, for
 * server/api/resend-verification.post.ts's characterization test. Kept
 * separate from `makeUser` (which always inserts `emailVerified: true` and
 * never sets `locale`) rather than widening that export, per this
 * sub-project's "additive only" rule for shared test files.
 */
export async function makeUserForVerification(input: {
  id?: string;
  email?: string;
  name?: string;
  emailVerified?: boolean;
  locale?: "de" | "en" | null;
}) {
  const suffix = nextSuffix();
  const id = input.id ?? `test-verify-user-${suffix}`;
  const email = input.email ?? `test-verify-user-${suffix}@example.com`;

  await db
    .insert(user)
    .values({
      id,
      name: input.name ?? `Test Verify User ${suffix}`,
      email,
      emailVerified: input.emailVerified ?? false,
      locale: input.locale ?? null,
    })
    .onConflictDoNothing();

  return { id, email };
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): an MCP OAuth consent
 * grant, for server/api/account/mcp/consents/[id].delete.ts's
 * characterization test. No prior fixture touches `mcp_oauth_consents`.
 */
export async function makeMcpOauthConsent(input: {
  userId: string;
  clientId?: string;
  resource?: string;
  scope?: string;
  revokedAt?: Date | null;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(mcpOauthConsents)
    .values({
      clientId: input.clientId ?? `test-mcp-client-${suffix}`,
      userId: input.userId,
      resource: input.resource ?? "https://example.com/mcp",
      scope: input.scope ?? "mcp:read",
      revokedAt: input.revokedAt ?? null,
    })
    .returning();

  return row!;
}

/** A finished site audit, with the findings it left (`is_new` as given). */
export async function makeAuditRunWithFindings(input: {
  projectId: number;
  cuid?: string;
  finishedAt?: Date;
  status?: "completed" | "failed";
  findings?: Array<{
    checkId: string;
    url: string;
    severity: "critical" | "warning" | "info";
    isNew: boolean | null;
  }>;
}) {
  const [run] = await db
    .insert(auditRuns)
    .values({
      ...(input.cuid ? { cuid: input.cuid } : {}),
      projectId: input.projectId,
      status: input.status ?? "completed",
      trigger: "manual",
      options: {
        startUrl: "https://example.com/",
        maxPages: 100,
        lighthouse: "off",
        renderJavascript: false,
        excludePaths: [],
      },
      startUrl: "https://example.com/",
      startedAt: input.finishedAt ?? FIXED_NOW,
      finishedAt: input.finishedAt ?? FIXED_NOW,
    })
    .returning();

  if (input.findings?.length) {
    await db.insert(auditFindings).values(
      input.findings.map((finding) => ({
        runId: run!.id,
        projectId: input.projectId,
        checkId: finding.checkId,
        severity: finding.severity,
        url: finding.url,
        value: {},
        isNew: finding.isNew,
      })),
    );
  }
  return run!;
}

/** One page row of a comparison; slot 0 is the own page. */
export async function makePageComparisonPage(input: {
  comparisonId: number;
  projectId: number;
  slot?: 0 | 1 | 2;
  role?: "own" | "rival";
  url?: string;
  domain?: string;
  status?: typeof pageComparisonPages.$inferInsert.status;
  rank?: number | null;
  scoreTotal?: number | null;
  extractionVersion?: number;
  scoreVersion?: number;
}) {
  const slot = input.slot ?? 0;
  const suffix = nextSuffix();
  const [row] = await db
    .insert(pageComparisonPages)
    .values({
      cuid: `test-comparison-page-${suffix}`,
      comparisonId: input.comparisonId,
      projectId: input.projectId,
      slot,
      role: input.role ?? (slot === 0 ? "own" : "rival"),
      url: input.url ?? `https://seite-${suffix}.example/`,
      domain: input.domain ?? `seite-${suffix}.example`,
      status: input.status ?? "queued",
      rank: input.rank ?? null,
      scoreTotal: input.scoreTotal ?? null,
      extractionVersion: input.extractionVersion ?? 1,
      scoreVersion: input.scoreVersion ?? 1,
    })
    .returning();
  return row!;
}

/** A comparison with its pages; without `pages`, one own and two rival rows. */
export async function makePageComparison(input: {
  projectId: number;
  trackedKeywordId: number;
  status?: typeof pageComparisons.$inferInsert.status;
  keyword?: string;
  device?: "desktop" | "mobile";
  createdAt?: Date;
  startedAt?: Date | null;
  pages?: Array<
    Omit<
      Parameters<typeof makePageComparisonPage>[0],
      "comparisonId" | "projectId"
    >
  >;
}) {
  const suffix = nextSuffix();
  const [comparison] = await db
    .insert(pageComparisons)
    .values({
      cuid: `test-page-comparison-${suffix}`,
      projectId: input.projectId,
      trackedKeywordId: input.trackedKeywordId,
      keyword: input.keyword ?? "hochzeitsfotograf jena",
      device: input.device ?? "desktop",
      locationCode: 2276,
      languageCode: "de",
      status: input.status ?? "running",
      startedAt: input.startedAt ?? null,
      createdAt: input.createdAt ?? FIXED_NOW,
    })
    .returning();
  const pageInputs = input.pages ?? [{ slot: 0 }, { slot: 1 }, { slot: 2 }];
  const pages = [];
  for (const page of pageInputs) {
    pages.push(
      await makePageComparisonPage({
        ...page,
        comparisonId: comparison!.id,
        projectId: input.projectId,
      }),
    );
  }
  return { ...comparison!, pages };
}

export async function makeBingConnection(input: {
  userId: string;
  accountEmail?: string;
  scopes?: string[];
  expiresAt?: Date;
  reauthRequiredAt?: Date | null;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(bingConnections)
    .values({
      cuid: `test-bing-conn-${suffix}`,
      userId: input.userId,
      accountEmail: input.accountEmail ?? `bing-${suffix}@example.com`,
      accessTokenEncrypted: "test-access",
      refreshTokenEncrypted: "test-refresh",
      scopes: input.scopes ?? ["webmaster.manage"],
      expiresAt: input.expiresAt ?? new Date(FIXED_NOW.getTime() + 3_600_000),
      reauthRequiredAt: input.reauthRequiredAt ?? null,
    })
    .returning({ id: bingConnections.id, cuid: bingConnections.cuid });
  return row!;
}

export async function makeBingSite(input: {
  projectId: number;
  bingConnectionId?: number | null;
  siteUrl?: string;
  lastSyncAt?: Date | null;
  lastSyncStatus?: typeof projectBingSites.$inferInsert.lastSyncStatus;
  canSubmit?: boolean | null;
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(projectBingSites)
    .values({
      cuid: `test-bing-site-${suffix}`,
      projectId: input.projectId,
      bingConnectionId: input.bingConnectionId ?? null,
      siteUrl: input.siteUrl ?? "https://example.com/",
      lastSyncAt: input.lastSyncAt ?? null,
      lastSyncStatus: input.lastSyncStatus ?? null,
      canSubmit: input.canSubmit ?? null,
    })
    .returning({ id: projectBingSites.id, cuid: projectBingSites.cuid });
  return row!;
}

export async function makeBingQueryWeekly(input: {
  siteId: number;
  periodDate: string;
  query: string;
  clicks?: number;
  impressions?: number;
  avgClickPosition?: number | null;
  avgImpressionPosition?: number | null;
}) {
  await db.insert(bingQueryWeekly).values({
    projectBingSiteId: input.siteId,
    periodDate: input.periodDate,
    query: input.query,
    clicks: input.clicks ?? 0,
    impressions: input.impressions ?? 0,
    avgClickPosition: input.avgClickPosition ?? null,
    avgImpressionPosition: input.avgImpressionPosition ?? null,
  });
}

export async function makeBingPageWeekly(input: {
  siteId: number;
  periodDate: string;
  pageUrl: string;
  pageId?: number | null;
  clicks?: number;
  impressions?: number;
  avgClickPosition?: number | null;
  avgImpressionPosition?: number | null;
}) {
  await db.insert(bingPageWeekly).values({
    projectBingSiteId: input.siteId,
    periodDate: input.periodDate,
    pageUrl: input.pageUrl,
    pageId: input.pageId ?? null,
    clicks: input.clicks ?? 0,
    impressions: input.impressions ?? 0,
    avgClickPosition: input.avgClickPosition ?? null,
    avgImpressionPosition: input.avgImpressionPosition ?? null,
  });
}

export async function makeBingTrafficDaily(input: {
  siteId: number;
  date: string;
  clicks?: number;
  impressions?: number;
}) {
  await db.insert(bingTrafficDaily).values({
    projectBingSiteId: input.siteId,
    date: input.date,
    clicks: input.clicks ?? 0,
    impressions: input.impressions ?? 0,
  });
}

export async function makeBingCrawlDaily(input: {
  siteId: number;
  date: string;
  crawledPages?: number | null;
  crawlErrors?: number | null;
  inIndex?: number | null;
  inLinks?: number | null;
}) {
  await db.insert(bingCrawlDaily).values({
    projectBingSiteId: input.siteId,
    date: input.date,
    crawledPages: input.crawledPages ?? null,
    crawlErrors: input.crawlErrors ?? null,
    inIndex: input.inIndex ?? null,
    inLinks: input.inLinks ?? null,
  });
}
