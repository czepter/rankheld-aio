import { db } from "#server/db";
import {
  gscConnections,
  gscDaily,
  gscDailyPage,
  gscDailyQuery,
  projectGscProperties,
  projects,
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
