/**
 * The generated part of the MCP tenant isolation matrix: one block per tool in
 * the registry. Every refused call is checked twice — through `wrapTool` (the
 * path a client takes, proving the guard) and through `def.run` without the
 * guard (proving the service's own ownership check).
 */
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";

import { db } from "#server/db";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import {
  analyticsDaily,
  analyticsTokenConnections,
  bingConnections,
  bingCrawlDaily,
  bingCrawlIssueDaily,
  bingLinkCountsDaily,
  bingPageWeekly,
  bingQueryWeekly,
  bingSyncRuns,
  bingTrafficDaily,
  bingUrlSubmissions,
  indexnowKeys,
  indexnowSubmissions,
  indexnowUrlState,
  keywordQueries,
  mcpProjectContexts,
  pageComparisonBacklinkReads,
  pageComparisonPages,
  pageComparisons,
  pageInspectionEvents,
  pages,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
  projectAnalyticsSources,
  projectBingSites,
  projectMembers,
  projects,
  teamMembers,
  serpKeywords,
  syncEvents,
  trackedKeywords,
  user,
} from "#server/db/schema.postgres";
import {
  makeAnnotation,
  makeAnnotationKeywordLink,
  makeAnnotationPageLink,
  makeDataforseoLanguage,
  makeDataforseoLocation,
  makeKeywordQuery,
  makeMcpProjectContext,
  makePage,
  makePageComparison,
  makeProject,
  makeProjectMember,
  makeResearchSearch,
  makeSerpKeyword,
  makeSyncEvent,
  makeTeam,
  makeTeamMember,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import {
  clearProviderRedis,
  createFakeProvider,
} from "#server/test/backlinks-fake-provider";
import { fillComparisonSignals } from "#server/test/measure-seed";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  ISOLATION_FIXTURES,
  type IsolationFixture,
  type IsolationIds,
} from "#server/test/mcp-isolation-fixtures";
import { MCP_SCOPES } from "#server/utils/mcp/metadata";
import { roleHasCapability } from "~~/shared/utils/project-capabilities";
import type { OAuthUserPrincipal } from "#server/utils/mcp/sdk/principal";
import {
  wrapTool,
  type ToolCallResult,
  type ToolRunContext,
} from "#server/utils/mcp/sdk/tool-wrapper";
import { RANKHELD_USER_TOOL_DEFS } from "#server/utils/mcp/user/tool-defs";

const ACCESS_DENIED_TEXT = "You do not have access to this resource.";

/** Tools whose target row is scoped to its author as well as the project. */
const AUTHOR_SCOPED_TOOLS = new Set(["rankheld_update_annotation"]);

export const ISOLATION_SECRET = "isolation-matrix-secret-32-characters-x";

/** One analytics source with a stored day, so reads have something to leak. */
async function seedAnalytics(projectId: number, userId: string, label: string) {
  const [connection] = await db
    .insert(analyticsTokenConnections)
    .values({
      cuid: `iso-analytics-${label}`,
      userId,
      provider: "matomo",
      baseUrl: `https://stats-${label.toLowerCase()}.example`,
      label: `Tenant ${label} stats`,
      tokenEncrypted: "enc-token",
    })
    .returning({ id: analyticsTokenConnections.id });
  const [source] = await db
    .insert(projectAnalyticsSources)
    .values({
      projectId,
      provider: "matomo",
      tokenConnectionId: connection!.id,
      siteId: "1",
      siteName: `Tenant ${label} site`,
    })
    .returning({ id: projectAnalyticsSources.id });
  await db.insert(analyticsDaily).values({
    analyticsSourceId: source!.id,
    date: "2026-07-05",
    sessions: 10,
    activeUsers: 9,
    engagedSessions: 8,
    keyEvents: 1,
    revenue: 1,
    fetchedAt: new Date("2026-07-06T00:00:00.000Z"),
  });
}

type Tenant = IsolationIds & { name: string };

export type IsolationWorld = {
  userA: string;
  userB: string;
  /** Editor of A1 (owned by userA). */
  editor: string;
  /** Viewer of A1. */
  viewer: string;
  /** Was a member of A1 and was removed. */
  removed: string;
  /** Editor of userA's team, which holds A1 and not A2. */
  teamEditor: string;
  /** Viewer of that team. */
  teamViewer: string;
  /** Editor of userB's team, which holds B1. */
  otherTeam: string;
  /** Was in userA's team and was removed. */
  teamRemoved: string;
  A1: Tenant;
  A2: Tenant;
  B1: Tenant;
};

async function seedProject(userId: string, label: string): Promise<Tenant> {
  const name = `Tenant ${label} project`;
  const rootUrl = `https://tenant-${label.toLowerCase()}.example`;
  const project = await makeProject({
    userId,
    cuid: `iso-project-${label}`,
    name,
    rootUrl,
  });
  const text = `tenant ${label.toLowerCase()} keyword`;

  const page = await makePage({
    projectId: project.id,
    cuid: `iso-page-${label}`,
    url: `${rootUrl}/landing`,
  });
  const query = await makeKeywordQuery({
    projectId: project.id,
    cuid: `iso-query-${label}`,
    query: text,
    normalizedQuery: text,
  });
  const serpKeyword = await makeSerpKeyword({
    keyword: text,
    normalizedKeyword: text,
  });
  const tracked = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: serpKeyword.id,
    cuid: `iso-tracked-${label}`,
    keyword: text,
    normalizedKeyword: text,
  });
  const annotation = await makeAnnotation({
    projectId: project.id,
    userId,
    cuid: `iso-annotation-${label}`,
    date: "2026-07-05",
    note: `Tenant ${label} note`,
    kind: "measure",
  });
  await makeAnnotationKeywordLink({
    annotationId: annotation.id,
    keyword: text,
  });
  await makeAnnotationPageLink({
    annotationId: annotation.id,
    page: `${rootUrl}/landing`,
  });
  const researchSearch = await makeResearchSearch({
    projectId: project.id,
    userId,
    cuid: `iso-research-search-${label}`,
    kind: "paa",
    params: {
      keyword: text,
      locationCode: 2276,
      languageCode: "de",
      device: "desktop",
      clickDepth: 4,
    },
    label: text,
  });
  // Finished, so a new comparison for the keyword may start.
  const comparison = await makePageComparison({
    projectId: project.id,
    trackedKeywordId: tracked.id,
    keyword: text,
    status: "done",
    pages: [
      { slot: 0, url: `${rootUrl}/landing`, status: "done" },
      {
        slot: 1,
        url: `https://rival-${label.toLowerCase()}-one.example/a`,
        status: "done",
      },
      {
        slot: 2,
        url: `https://rival-${label.toLowerCase()}-two.example/b`,
        status: "done",
      },
    ],
  });
  // Signals on the own page and the first rival, so the comparison has gaps.
  await fillComparisonSignals(comparison);
  await seedAnalytics(project.id, userId, label);
  await makeSyncEvent({
    projectId: project.id,
    title: `Tenant ${label} sync`,
  });
  await makeMcpProjectContext({
    projectId: project.id,
    userId,
    contextKey: "notes",
    content: `Tenant ${label} context`,
  });

  return {
    project: project.cuid,
    name,
    rootUrl,
    children: {
      annotation: annotation.cuid,
      tracked_keyword: tracked.cuid,
      keyword_query: query.cuid,
      page: page.cuid,
      research_search: researchSearch.cuid,
      page_comparison: comparison.cuid,
    },
  };
}

/** User A with projects A1 and A2, user B with B1. */
export async function seedIsolationWorld(): Promise<IsolationWorld> {
  const userA = (await makeUser({ id: "iso-user-a" })).id;
  const userB = (await makeUser({ id: "iso-user-b" })).id;
  await makeDataforseoLocation({
    locationCode: 2276,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
  });
  await makeDataforseoLanguage({ languageCode: "de", languageName: "German" });
  // Backlinks are off until an admin switches them on; the page comparison
  // backlink tool needs them (its provider is the fake of the matrix).
  await db.insert(user).values({
    id: "iso-admin",
    name: "Isolation admin",
    email: "iso-admin@example.com",
    emailVerified: true,
    role: "admin",
  });
  const { updateInstanceSettings } =
    await import("#server/services/settings/instance-settings");
  await updateInstanceSettings("iso-admin", { "backlinks.enabled": true });

  const editor = (await makeUser({ id: "iso-user-editor" })).id;
  const viewer = (await makeUser({ id: "iso-user-viewer" })).id;
  const removed = (await makeUser({ id: "iso-user-removed" })).id;
  const A1 = await seedProject(userA, "A1");
  const [a1] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.cuid, A1.project));
  for (const [userId, role] of [
    [editor, "editor"],
    [viewer, "viewer"],
    [removed, "viewer"],
  ] as const) {
    await makeProjectMember({
      projectId: a1!.id,
      userId,
      role,
      invitedBy: userA,
    });
  }
  // Removal ends access with the commit of the delete, nothing else.
  await db
    .delete(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, a1!.id),
        eq(projectMembers.userId, removed),
      ),
    );

  const A2 = await seedProject(userA, "A2");
  const B1 = await seedProject(userB, "B1");

  const teamEditor = (await makeUser({ id: "iso-user-team-editor" })).id;
  const teamViewer = (await makeUser({ id: "iso-user-team-viewer" })).id;
  const otherTeam = (await makeUser({ id: "iso-user-other-team" })).id;
  const teamRemoved = (await makeUser({ id: "iso-user-team-removed" })).id;
  const [b1] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.cuid, B1.project));
  const teamA = await makeTeam({ userId: userA, projectIds: [a1!.id] });
  const teamB = await makeTeam({ userId: userB, projectIds: [b1!.id] });
  for (const [teamId, userId, role] of [
    [teamA.id, teamEditor, "editor"],
    [teamA.id, teamViewer, "viewer"],
    [teamA.id, teamRemoved, "editor"],
    [teamB.id, otherTeam, "editor"],
  ] as const) {
    await makeTeamMember({ teamId, userId, role });
  }
  await db.delete(teamMembers).where(eq(teamMembers.userId, teamRemoved));

  return {
    userA,
    userB,
    editor,
    viewer,
    removed,
    teamEditor,
    teamViewer,
    otherTeam,
    teamRemoved,
    A1,
    A2,
    B1,
  };
}

/** Whether a tool's input schema declares `param` as an array. */
function isListField(schema: z.ZodType, param: string): boolean {
  const property = (
    z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as {
      properties?: Record<
        string,
        { type?: string; anyOf?: Array<{ type?: string }> }
      >;
    }
  ).properties?.[param];
  return (
    property?.type === "array" ||
    (property?.anyOf ?? []).some((option) => option.type === "array")
  );
}

/** Every row a write tool could touch, for "nothing changed" checks. */
export async function snapshotRows() {
  return {
    projects: await db.select().from(projects).orderBy(asc(projects.id)),
    analyticsSources: await db
      .select()
      .from(projectAnalyticsSources)
      .orderBy(asc(projectAnalyticsSources.id)),
    analyticsTokenConnections: await db
      .select()
      .from(analyticsTokenConnections)
      .orderBy(asc(analyticsTokenConnections.id)),
    analyticsDaily: await db
      .select()
      .from(analyticsDaily)
      .orderBy(asc(analyticsDaily.analyticsSourceId), asc(analyticsDaily.date)),
    pageInspectionEvents: await db
      .select()
      .from(pageInspectionEvents)
      .orderBy(
        asc(pageInspectionEvents.pageId),
        asc(pageInspectionEvents.capturedAt),
      ),
    annotations: await db
      .select()
      .from(performanceAnnotations)
      .orderBy(asc(performanceAnnotations.id)),
    annotationKeywords: await db
      .select()
      .from(performanceAnnotationKeywords)
      .orderBy(
        asc(performanceAnnotationKeywords.annotationId),
        asc(performanceAnnotationKeywords.keyword),
      ),
    annotationPages: await db
      .select()
      .from(performanceAnnotationPages)
      .orderBy(
        asc(performanceAnnotationPages.annotationId),
        asc(performanceAnnotationPages.page),
      ),
    serpKeywords: await db
      .select()
      .from(serpKeywords)
      .orderBy(asc(serpKeywords.id)),
    trackedKeywords: await db
      .select()
      .from(trackedKeywords)
      .orderBy(asc(trackedKeywords.id)),
    keywordQueries: await db
      .select()
      .from(keywordQueries)
      .orderBy(asc(keywordQueries.id)),
    pages: await db.select().from(pages).orderBy(asc(pages.id)),
    contexts: await db
      .select()
      .from(mcpProjectContexts)
      .orderBy(asc(mcpProjectContexts.id)),
    syncEvents: await db.select().from(syncEvents).orderBy(asc(syncEvents.id)),
    pageComparisons: await db
      .select()
      .from(pageComparisons)
      .orderBy(asc(pageComparisons.id)),
    pageComparisonPages: await db
      .select()
      .from(pageComparisonPages)
      .orderBy(asc(pageComparisonPages.id)),
    pageComparisonBacklinkReads: await db
      .select()
      .from(pageComparisonBacklinkReads)
      .orderBy(asc(pageComparisonBacklinkReads.id)),
    indexnowKeys: await db
      .select()
      .from(indexnowKeys)
      .orderBy(asc(indexnowKeys.projectId)),
    indexnowSubmissions: await db
      .select()
      .from(indexnowSubmissions)
      .orderBy(asc(indexnowSubmissions.id)),
    indexnowUrlState: await db
      .select()
      .from(indexnowUrlState)
      .orderBy(asc(indexnowUrlState.projectId), asc(indexnowUrlState.url)),
    bingConnections: await db
      .select()
      .from(bingConnections)
      .orderBy(asc(bingConnections.id)),
    projectBingSites: await db
      .select()
      .from(projectBingSites)
      .orderBy(asc(projectBingSites.id)),
    bingSyncRuns: await db
      .select()
      .from(bingSyncRuns)
      .orderBy(asc(bingSyncRuns.id)),
    bingTrafficDaily: await db.select().from(bingTrafficDaily),
    bingQueryWeekly: await db.select().from(bingQueryWeekly),
    bingPageWeekly: await db.select().from(bingPageWeekly),
    bingCrawlDaily: await db.select().from(bingCrawlDaily),
    bingCrawlIssueDaily: await db.select().from(bingCrawlIssueDaily),
    bingLinkCountsDaily: await db.select().from(bingLinkCountsDaily),
    bingUrlSubmissions: await db
      .select()
      .from(bingUrlSubmissions)
      .orderBy(asc(bingUrlSubmissions.id)),
  };
}

const audit = { insert: async () => {} };

export type IsolationMatrixOptions = {
  /** Names of the handlers called, recorded by the caller's `vi.mock`. */
  handlerCalls: string[];
  /** The project the principal must not reach. Default: B1. */
  denied?: (world: IsolationWorld) => IsolationIds;
  /**
   * Whether the services refuse that project on their own. False when only
   * the guard can (a key limited to one of the user's projects).
   */
  serviceRefuses?: boolean;
};

/**
 * `makePrincipal` builds the caller under test, which must reach A1, from the
 * requested scopes.
 */
export function runIsolationMatrix(
  makePrincipal: (
    world: IsolationWorld,
    scopes: string[],
  ) => OAuthUserPrincipal,
  options: IsolationMatrixOptions,
): void {
  const denied = options.denied ?? ((world: IsolationWorld) => world.B1);
  const serviceRefuses = options.serviceRefuses ?? true;

  for (const def of RANKHELD_USER_TOOL_DEFS) {
    describeToolIsolation(def);
  }

  function describeToolIsolation(
    def: (typeof RANKHELD_USER_TOOL_DEFS)[number],
  ) {
    describeIntegration(`tenant isolation: ${def.name}`, () => {
      const name = def.name;
      let world: IsolationWorld;
      let fixture: IsolationFixture;

      // The live PAA lookup is billed and goes through the provider gateway:
      // a configured provider and a transport that answers offline.
      const savedEnv = {
        login: process.env.DATAFORSEO_LOGIN,
        password: process.env.DATAFORSEO_PASSWORD,
      };
      // The backlinks of a comparison are answered by the fake of the
      // backlink suites; everything else gets an empty answer.
      const backlinkProvider = createFakeProvider();
      beforeAll(async () => {
        process.env.DATAFORSEO_LOGIN = "isolation-login";
        process.env.DATAFORSEO_PASSWORD = "isolation-password";
        await clearProviderRedis();
        setDataForSeoTransport(async (request) => {
          if (new URL(request.url).pathname.includes("/backlinks/")) {
            return backlinkProvider.transport(request);
          }
          return {
            status: 200,
            json: {
              status_code: 20000,
              cost: 0,
              tasks: [
                {
                  id: "offline",
                  status_code: 20000,
                  status_message: "Ok.",
                  cost: 0,
                  result: [{ items: [] }],
                },
              ],
            },
          };
        });
      });
      afterAll(() => {
        setDataForSeoTransport(null);
        for (const [key, value] of [
          ["DATAFORSEO_LOGIN", savedEnv.login],
          ["DATAFORSEO_PASSWORD", savedEnv.password],
        ] as const) {
          if (value === undefined) Reflect.deleteProperty(process.env, key);
          else process.env[key] = value;
        }
      });

      beforeAll(async () => {
        expect(
          ISOLATION_FIXTURES[name],
          `add an isolation fixture for ${name}`,
        ).toBeDefined();
        fixture = ISOLATION_FIXTURES[name]!;
        world = await withCleanDb(seedIsolationWorld);
      });

      const projectParam =
        def.access.project === "none" ? null : def.access.project.param;

      function ctx(
        scopes: string[] = [def.scope],
        userId?: string,
      ): ToolRunContext {
        return {
          principal: {
            ...makePrincipal(world, scopes),
            ...(userId ? { userId } : {}),
          },
          sessionId: "iso-session",
          requestId: "iso-request",
          secret: ISOLATION_SECRET,
          nowMs: () => 1_800_000_000_000,
        };
      }

      function guarded(
        input: Record<string, unknown>,
        scopes?: string[],
        userId?: string,
      ): Promise<ToolCallResult> {
        return wrapTool(def, { audit })(input, ctx(scopes, userId));
      }

      /** A client's whole call: for a write, the dry run and then the confirm. */
      async function confirmed(
        input: Record<string, unknown>,
        userId?: string,
      ): Promise<ToolCallResult> {
        const first = await guarded(input, undefined, userId);
        if (!def.destructive || first.isError) return first;
        const { confirmToken } = first.structuredContent as {
          confirmToken: string;
        };
        return guarded({ ...input, confirmToken }, undefined, userId);
      }

      /** `def.run` without the guard, as a comparable outcome. */
      async function unguarded(
        input: Record<string, unknown>,
        userId?: string,
      ) {
        try {
          const result = await def.run({
            input: def.inputSchema.parse(input),
            ctx: ctx(undefined, userId),
          });
          return { ok: true as const, result };
        } catch (error) {
          const typed = error as Error & { statusCode?: number };
          return {
            ok: false as const,
            message: typed.message,
            statusCode: typed.statusCode,
          };
        }
      }

      it("succeeds on the principal's own project with the tool's scope", async () => {
        const input = fixture.input(world.A1);
        if (def.destructive) {
          const first = await guarded(input);
          expect(first.structuredContent).toMatchObject({
            requiresConfirmation: true,
          });
        }
        const result = await confirmed(input);
        expect(result.isError, result.content[0]?.text).toBeFalsy();
        expect(
          (result.structuredContent as { status?: string }).status,
        ).not.toBe("not_found");
      });

      it("refuses every other scope, without a token or a handler call", async () => {
        const others = MCP_SCOPES.filter((scope) => scope !== def.scope);
        for (const scopes of [...others.map((s) => [s]), [...others], []]) {
          options.handlerCalls.length = 0;
          const result = await guarded(fixture.input(world.A1), scopes);
          expect(result).toEqual({
            content: [
              { type: "text", text: `Missing required scope: ${def.scope}` },
            ],
            isError: true,
          });
          expect(options.handlerCalls).toEqual([]);
        }
      });

      if (projectParam === null) {
        it("returns nothing of another tenant", async () => {
          const result = await confirmed(fixture.input(world.A1));
          expect(result.isError).toBeFalsy();
          const text = JSON.stringify(result);
          const other = denied(world) as Tenant;
          for (const secret of [
            other.project,
            other.name,
            other.rootUrl,
            ...Object.values(other.children),
          ]) {
            expect(text).not.toContain(secret);
          }
        });
        return;
      }

      const unknownProject = (): IsolationIds => ({
        ...denied(world),
        project: "iso-project-does-not-exist",
      });

      it("refuses a foreign project exactly like an unknown one", async () => {
        const before = await snapshotRows();
        const foreignInput = fixture.input(denied(world));
        const unknownInput = fixture.input(unknownProject());

        const foreign = await guarded(foreignInput);
        expect(foreign).toEqual({
          content: [{ type: "text", text: "Project not found" }],
          isError: true,
        });
        expect(await guarded(unknownInput)).toEqual(foreign);
        // A token does not get past the guard either.
        expect(
          await guarded({ ...foreignInput, confirmToken: "forged" }),
        ).toEqual(foreign);
        expect(await snapshotRows()).toEqual(before);
      });

      it.runIf(serviceRefuses)(
        "is refused by the service itself, without the guard",
        async () => {
          const before = await snapshotRows();
          const foreign = await unguarded(fixture.input(denied(world)));
          expect(foreign.ok, JSON.stringify(foreign)).toBe(false);
          expect(await unguarded(fixture.input(unknownProject()))).toEqual(
            foreign,
          );
          expect(await snapshotRows()).toEqual(before);
        },
      );

      // RANKH-81: what each member role may do with this tool, by the
      // capability the tool declares. The guard decides first, the service
      // decides again without it.
      const capability = def.access.capability;
      for (const [who, role, userId] of [
        ["an editor of the project", "editor", () => world.editor],
        ["a viewer of the project", "viewer", () => world.viewer],
        ["a team editor", "editor", () => world.teamEditor],
        ["a team viewer", "viewer", () => world.teamViewer],
      ] as const) {
        const allowed = roleHasCapability(role, capability);
        it(
          allowed
            ? `lets ${who} use it (${capability})`
            : `refuses ${who}: ${capability} is not theirs`,
          async () => {
            const input = fixture.input(world.A1);
            if (allowed) {
              const result = await confirmed(input, userId());
              if (AUTHOR_SCOPED_TOOLS.has(def.name)) {
                // The capability lets the member in; the row itself is the
                // owner's and stays out of reach until annotations belong to
                // the project (RANKH-81 stage 2a).
                expect(result.content[0]?.text).not.toBe(ACCESS_DENIED_TEXT);
                return;
              }
              expect(result.isError, result.content[0]?.text).toBeFalsy();
              return;
            }
            const before = await snapshotRows();
            expect(await guarded(input, undefined, userId())).toEqual({
              content: [
                {
                  type: "text",
                  text: ACCESS_DENIED_TEXT,
                },
              ],
              isError: true,
            });
            if (serviceRefuses) {
              const bare = await unguarded(input, userId());
              expect(bare.ok, JSON.stringify(bare)).toBe(false);
              expect(bare).toMatchObject({ statusCode: 403 });
            }
            expect(await snapshotRows()).toEqual(before);
          },
        );
      }

      for (const [who, userId] of [
        ["a removed member", () => world.removed],
        ["a removed team member", () => world.teamRemoved],
        ["a member of a foreign team", () => world.otherTeam],
      ] as const) {
        it(`treats ${who} like a stranger: the project is not found`, async () => {
          const before = await snapshotRows();
          const input = fixture.input(world.A1);
          expect(await guarded(input, undefined, userId())).toEqual({
            content: [{ type: "text", text: "Project not found" }],
            isError: true,
          });
          if (serviceRefuses) {
            const bare = await unguarded(input, userId());
            expect(bare).toMatchObject({ ok: false, statusCode: 404 });
          }
          expect(await snapshotRows()).toEqual(before);
        });
      }

      for (const child of def.access.children ?? []) {
        // A field that takes a list gets the id inside a list: a bare string
        // would fail the input schema and never reach the ownership check.
        const takesList = isListField(def.inputSchema, child.param);
        const probe = (value: string) => {
          const dropped = fixture.without?.[child.param] ?? [];
          return Object.fromEntries(
            Object.entries({
              ...fixture.input(world.A1),
              [child.param]: takesList ? [value] : value,
            }).filter(([field]) => !dropped.includes(field)),
          );
        };

        it(`treats a foreign ${child.param} like a random one`, async () => {
          const before = await snapshotRows();
          const foreignInput = probe(denied(world).children[child.kind]);
          const randomInput = probe("iso-child-does-not-exist");

          const foreign = await confirmed(foreignInput);
          expect(
            foreign.isError ||
              (foreign.structuredContent as { status?: string }).status ===
                "not_found",
            JSON.stringify(foreign),
          ).toBe(true);
          expect(await confirmed(randomInput)).toEqual(foreign);

          const bare = await unguarded(foreignInput);
          expect(
            !bare.ok ||
              (bare.result as { status?: string }).status === "not_found",
            JSON.stringify(bare),
          ).toBe(true);
          expect(await unguarded(randomInput)).toEqual(bare);

          expect(await snapshotRows()).toEqual(before);
        });
      }
    });
  }
}
