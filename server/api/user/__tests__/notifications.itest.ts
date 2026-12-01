import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  gscConnections,
  projectGscProperties,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeGscProperty,
  makeProject,
  makeSyncEvent,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { UserNotificationsResponse } from "~~/shared/types/user-notifications";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const daysAgo = (days: number) =>
  new Date(FIXED_NOW.getTime() - days * 86_400_000);

const REAUTH_AT = daysAgo(200);

async function requireReauth(propertyId: number) {
  const [property] = await db
    .select({ connectionId: projectGscProperties.gscConnectionId })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.id, propertyId));
  await db
    .update(gscConnections)
    .set({ reauthRequiredAt: REAUTH_AT })
    .where(eq(gscConnections.id, property!.connectionId!));
  return property!.connectionId!;
}

/** A project of a user, with a property on the user's own connection. */
async function ownedProject(userId: string, cuid: string, name: string) {
  const project = await makeProject({ userId, cuid, name });
  const property = await makeGscProperty({ projectId: project.id, userId });
  return { project, property };
}

describeIntegration("GET /api/user/notifications", () => {
  let handler: typeof import("#server/api/user/notifications.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/user/notifications.get")).default;
  });

  /* The 30 days are counted from the endpoint's clock. */
  async function atFixedNow(run: () => Promise<void>) {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    try {
      await withCleanDb(run);
    } finally {
      vi.useRealTimers();
    }
  }

  const inbox = async (userId: string | null) => {
    await mockSession(userId);
    return (await callEndpoint(handler, {
      query: { userId: "inbox-b" },
    })) as unknown as UserNotificationsResponse;
  };

  it("lists the user's reconnects first, then grouped failures, without raw fields", async () => {
    await atFixedNow(async () => {
      const a = await makeUser({ id: "inbox-a" });
      const b = await makeUser({ id: "inbox-b" });
      const mine = await ownedProject(a.id, "inbox-project-a", "Mine");
      const foreign = await ownedProject(b.id, "inbox-project-b", "Foreign");
      await requireReauth(mine.property.id);
      await requireReauth(foreign.property.id);

      const syncError = (
        projectId: number,
        propertyId: number | null,
        createdAt: Date,
      ) =>
        makeSyncEvent({
          projectId,
          projectGscPropertyId: propertyId,
          type: "error",
          title: "secret title",
          detail: "secret detail",
          metadata: { message: "secret metadata" },
          createdAt,
        });

      await syncError(mine.project.id, mine.property.id, daysAgo(3));
      await syncError(mine.project.id, mine.property.id, daysAgo(2));
      await syncError(mine.project.id, mine.property.id, daysAgo(29));
      /* Too old, and an error without a property (such as a CWV run). */
      await syncError(mine.project.id, mine.property.id, daysAgo(31));
      await syncError(mine.project.id, null, daysAgo(1));
      await makeSyncEvent({
        projectId: mine.project.id,
        type: "serp-measurement-failed",
        detail: "Keyword-Einheit 4711",
        createdAt: daysAgo(1),
      });
      /* Routine events. */
      await makeSyncEvent({
        projectId: mine.project.id,
        projectGscPropertyId: mine.property.id,
        type: "gsc-incremental-complete",
        createdAt: daysAgo(1),
      });
      await makeSyncEvent({
        projectId: mine.project.id,
        type: "serp-measurement-complete",
        createdAt: daysAgo(1),
      });
      await syncError(foreign.project.id, foreign.property.id, daysAgo(1));
      await makeSyncEvent({
        projectId: foreign.project.id,
        type: "serp-measurement-failed",
        createdAt: daysAgo(1),
      });

      const result = await inbox(a.id);
      const project = { id: "inbox-project-a", name: "Mine" };
      expect(result).toEqual({
        items: [
          {
            kind: "reauth",
            project,
            at: REAUTH_AT.toISOString(),
            count: null,
          },
          {
            kind: "serp-failed",
            project,
            at: daysAgo(1).toISOString(),
            count: 1,
          },
          {
            kind: "sync-error",
            project,
            at: daysAgo(2).toISOString(),
            count: 3,
          },
        ],
        more: false,
      });
      expect(JSON.stringify(result)).not.toMatch(
        /secret|4711|Foreign|inbox-project-b/,
      );
    });
  });

  it("ignores a property that points at another user's connection", async () => {
    await atFixedNow(async () => {
      const a = await makeUser({ id: "inbox-a" });
      const b = await makeUser({ id: "inbox-b" });
      const theirs = await ownedProject(b.id, "inbox-project-b", "Theirs");
      const connectionId = await requireReauth(theirs.property.id);
      const project = await makeProject({
        userId: a.id,
        cuid: "inbox-project-a",
      });
      const property = await makeGscProperty({ projectId: project.id });
      await db
        .update(projectGscProperties)
        .set({ gscConnectionId: connectionId })
        .where(eq(projectGscProperties.id, property.id));

      expect(await inbox(a.id)).toEqual({ items: [], more: false });
    });
  });

  it("lists twenty event entries and says when there are more", async () => {
    await atFixedNow(async () => {
      const a = await makeUser({ id: "inbox-a" });
      const addFailure = async (number: number) => {
        const project = await makeProject({
          userId: a.id,
          cuid: `inbox-many-${number}`,
        });
        await makeSyncEvent({
          projectId: project.id,
          type: "serp-measurement-failed",
          createdAt: new Date(FIXED_NOW.getTime() - number * 60_000),
        });
      };
      for (let number = 1; number <= 20; number += 1) {
        await addFailure(number);
      }

      const twenty = await inbox(a.id);
      expect(twenty.items).toHaveLength(20);
      expect(twenty.more).toBe(false);

      await addFailure(21);
      const more = await inbox(a.id);
      expect(more.items).toHaveLength(20);
      expect(more.more).toBe(true);
      /* Newest first: the oldest entry is the one left out. */
      expect(more.items[0]!.project.id).toBe("inbox-many-1");
      expect(more.items.at(-1)!.project.id).toBe("inbox-many-20");
    });
  });

  it("is empty for a user without projects", async () => {
    await atFixedNow(async () => {
      const a = await makeUser({ id: "inbox-a" });
      expect(await inbox(a.id)).toEqual({ items: [], more: false });
    });
  });

  it("answers 401 without a session", async () => {
    await atFixedNow(async () => {
      await expect(inbox(null)).rejects.toMatchObject({ statusCode: 401 });
    });
  });
});
