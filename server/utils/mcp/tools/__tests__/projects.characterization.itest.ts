import { expect, it } from "vitest";

import { db } from "#server/db";
import { mcpProjectContexts } from "#server/db/schema.postgres";
import type { McpRequestAuth } from "#server/utils/mcp/auth";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import {
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const authFor = (userId: string): McpRequestAuth => ({
  userId,
  clientId: "characterization-client",
  scopes: [],
  resource: "https://example.com/mcp",
  tokenId: "characterization-token",
});

describeIntegration("MCP project tools characterization", () => {
  it("matches the committed list + context contract", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "mcp-char-user" });

      const synced = await makeProject({
        userId: user.id,
        cuid: "mcp-char-synced",
        name: "Synced Project",
        rootUrl: "https://synced.example.com",
      });
      await makeGscProperty({
        projectId: synced.id,
        userId: user.id,
        propertyUrl: "sc-domain:synced.example.com",
        lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      await makeProject({
        userId: user.id,
        cuid: "mcp-char-bare",
        name: "Bare Project",
        rootUrl: "https://bare.example.com",
      });

      const notStarted = await makeProject({
        userId: user.id,
        cuid: "mcp-char-notstarted",
        name: "Not Started Project",
        rootUrl: "https://notstarted.example.com",
      });
      await makeGscProperty({
        projectId: notStarted.id,
        userId: user.id,
        propertyUrl: "sc-domain:notstarted.example.com",
        lastSyncAt: null,
        lastSyncStatus: null,
      });

      // Seeded out of alphabetical order to prove persistedContext is sorted
      // by contextKey, not by insertion order.
      await db.insert(mcpProjectContexts).values({
        projectId: synced.id,
        userId: user.id,
        contextKey: "zeta-notes",
        content: "Zeta notes body",
        sourceClientId: "characterization-client",
      });
      await db.insert(mcpProjectContexts).values({
        projectId: synced.id,
        userId: user.id,
        contextKey: "alpha-brief",
        content: "Alpha brief body",
        sourceClientId: "characterization-client",
      });

      // A different user's context row on the same project must never leak
      // into this user's persistedContext.
      const otherUser = await makeUser({ id: "mcp-char-other-user" });
      await db.insert(mcpProjectContexts).values({
        projectId: synced.id,
        userId: otherUser.id,
        contextKey: "intruder-note",
        content: "Should never appear",
        sourceClientId: "characterization-client",
      });

      const handlers = createRankheldMcpToolHandlers();
      const auth = authFor(user.id);

      const list = await handlers.rankheld_list_projects({
        input: { limit: 25 },
        auth,
      });
      const syncedContext = await handlers.rankheld_get_project_context({
        input: { project_cuid: "mcp-char-synced" },
        auth,
      });
      const bareContext = await handlers.rankheld_get_project_context({
        input: { project_cuid: "mcp-char-bare" },
        auth,
      });

      expect({
        list: {
          ...list,
          projects: [...list.projects].sort((a, b) =>
            a.cuid.localeCompare(b.cuid),
          ),
        },
        syncedContext,
        bareContext,
      }).toMatchSnapshot();
    });
  });

  it("paginates the project list with a cursor", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "mcp-char-page-user" });

      const cuids = [
        "mcp-page-a",
        "mcp-page-b",
        "mcp-page-c",
        "mcp-page-d",
      ] as const;
      for (const cuid of cuids) {
        await makeProject({
          userId: user.id,
          cuid,
          name: `Page Project ${cuid}`,
          rootUrl: `https://${cuid}.example.com`,
        });
      }

      const handlers = createRankheldMcpToolHandlers();
      const auth = authFor(user.id);

      const firstPage = await handlers.rankheld_list_projects({
        input: { limit: 2 },
        auth,
      });
      expect(firstPage.nextCursor).not.toBeNull();

      const secondPage = await handlers.rankheld_list_projects({
        input: { limit: 2, cursor: firstPage.nextCursor as string },
        auth,
      });

      const firstPageCuids = firstPage.projects.map((p) => p.cuid);
      const secondPageCuids = secondPage.projects.map((p) => p.cuid);
      for (const cuid of secondPageCuids) {
        expect(firstPageCuids).not.toContain(cuid);
      }

      expect({ firstPage, secondPage }).toMatchSnapshot();

      // Non-overlap alone is satisfied by a lossy implementation too (that is
      // exactly how the cursor off-by-one survived). Walk the cursor to
      // exhaustion and assert completeness: the union of every page must
      // equal the full seeded set, with nothing skipped at a page boundary.
      const seenCuids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await handlers.rankheld_list_projects({
          input: { limit: 2, cursor },
          auth,
        });
        seenCuids.push(...page.projects.map((p) => p.cuid));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);

      expect(new Set(seenCuids)).toEqual(new Set(cuids));
      expect(seenCuids).toHaveLength(cuids.length);
    });
  });

  it("treats a non-numeric cursor as the first page instead of 500ing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "mcp-char-bad-cursor-user" });
      await makeProject({
        userId: user.id,
        cuid: "mcp-bad-cursor-project",
        name: "Bad Cursor Project",
        rootUrl: "https://bad-cursor.example.com",
      });

      const handlers = createRankheldMcpToolHandlers();
      const auth = authFor(user.id);

      const firstPage = await handlers.rankheld_list_projects({
        input: { limit: 25 },
        auth,
      });

      // A garbage cursor must not reach the database as `gt(id, NaN)` (which
      // Postgres rejects with "invalid input syntax for type bigint" and
      // 500s the whole tool call) — it must be treated as no cursor at all.
      const badCursorPage = await handlers.rankheld_list_projects({
        input: { limit: 25, cursor: "abc" },
        auth,
      });

      expect(badCursorPage).toEqual(firstPage);
    });
  });

  it("refuses a project owned by someone else", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      const project = await makeProject({ userId: owner.id });

      const handlers = createRankheldMcpToolHandlers();

      await expect(
        handlers.rankheld_get_project_context({
          input: { project_cuid: project.cuid },
          auth: authFor(intruder.id),
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
