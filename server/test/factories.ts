import { db } from "#server/db";
import {
  gscConnections,
  gscDaily,
  gscDailyCountry,
  gscDailyPage,
  gscDailyPageCountry,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  keywordQueries,
  mcpProjectContexts,
  pages,
  pageStateEvents,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
  projectGscProperties,
  projects,
  sitemapUrlMembershipEvents,
  syncEvents,
  unassignedKeywordDaily,
  unassignedKeywordPageDaily,
  user,
} from "#server/db/schema.postgres";

/** Pinned clock. Every fixture date is expressed relative to this instant. */
export const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

let sequence = 0;
const nextSuffix = () => String(++sequence).padStart(4, "0");

export function resetFactorySequence() {
  sequence = 0;
}

export async function makeUser(overrides: { id?: string; email?: string } = {}) {
  const suffix = nextSuffix();
  const id = overrides.id ?? `test-user-${suffix}`;

  await db
    .insert(user)
    .values({
      id,
      name: `Test User ${suffix}`,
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
}) {
  const suffix = nextSuffix();
  const [row] = await db
    .insert(projects)
    .values({
      cuid: input.cuid ?? `test-project-${suffix}`,
      userId: input.userId,
      name: input.name ?? `Test Project ${suffix}`,
      rootUrl: input.rootUrl ?? "https://example.com",
    })
    .returning({ id: projects.id, cuid: projects.cuid });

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
  redirectChain?: string[] | null;
  finalUrl?: string | null;
  canonicalUrl?: string | null;
  metaRobots?: string | null;
  robotsBlocked?: boolean | null;
  errorMessage?: string | null;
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
  });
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
