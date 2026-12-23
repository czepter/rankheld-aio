import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { projectShareLinks, trackedKeywords } from "#server/db/schema.postgres";
import {
  createShareLink,
  listShareLinks,
  revokeShareLink,
} from "#server/services/share/links";
import { hashShareToken } from "#server/services/share/token";
import {
  makeProject,
  makeProjectMember,
  makeProjectShareLink,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeTrackedKeywordGroup,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-07-15T12:00:00.000Z");
const base = {
  view: "serp_overview",
  periodDays: 28,
  expiresInDays: null,
  locale: "de",
} as const;

async function setup() {
  const owner = (await makeUser({ id: "sl-owner" })).id;
  const editor = (await makeUser({ id: "sl-editor" })).id;
  const viewer = (await makeUser({ id: "sl-viewer" })).id;
  const stranger = (await makeUser({ id: "sl-stranger" })).id;
  const project = await makeProject({ userId: owner, cuid: "sl-project" });
  const other = await makeProject({ userId: stranger, cuid: "sl-other" });
  await makeProjectMember({
    projectId: project.id,
    userId: editor,
    role: "editor",
  });
  await makeProjectMember({
    projectId: project.id,
    userId: viewer,
    role: "viewer",
  });
  const unit = await makeSerpKeyword({
    keyword: "shoes",
    normalizedKeyword: "shoes",
  });
  const keyword = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: "shoes",
    normalizedKeyword: "shoes",
  });
  const foreignKeyword = await makeTrackedKeyword({
    projectId: other.id,
    serpKeywordId: unit.id,
    keyword: "shoes",
    normalizedKeyword: "shoes",
  });
  const group = await makeTrackedKeywordGroup({
    projectId: project.id,
    name: "Footwear",
  });
  const foreignGroup = await makeTrackedKeywordGroup({
    projectId: other.id,
    name: "Theirs",
  });
  return {
    owner,
    editor,
    viewer,
    stranger,
    project,
    other,
    keyword,
    foreignKeyword,
    group,
    foreignGroup,
  };
}

describeIntegration("share links of the owner", () => {
  it("returns the address once and stores only the token's hash", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const created = await createShareLink(w.owner, "sl-project", base, {
        now: NOW,
        baseUrl: "https://app.example/",
      });
      expect(created.url).toMatch(
        /^https:\/\/app\.example\/s\/[A-Za-z0-9_-]{43}$/,
      );
      const token = created.url.split("/").pop()!;
      const [row] = await db.select().from(projectShareLinks);
      expect(row!.tokenSha256).toBe(hashShareToken(token));
      expect(JSON.stringify(row)).not.toContain(token);

      const list = await listShareLinks(w.owner, "sl-project", NOW);
      expect(Object.keys(list.links[0]!).sort()).toEqual([
        "areas",
        "createdAt",
        "cuid",
        "expiresAt",
        "lastAccessedAt",
        "locale",
        "periodDays",
        "status",
        "targetId",
        "targetLabel",
        "view",
      ]);
      const text = JSON.stringify([list, created.link]);
      expect(text).not.toContain(token);
      expect(text).not.toContain(row!.tokenSha256);
    });
  });

  it("builds the English address, the expiry and the target label", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const keyword = await createShareLink(
        w.owner,
        "sl-project",
        {
          view: "serp_keyword",
          targetId: w.keyword.cuid,
          periodDays: 90,
          expiresInDays: 7,
          locale: "en",
        },
        { now: NOW, baseUrl: "https://app.example" },
      );
      expect(keyword.url).toContain("https://app.example/en/s/");
      expect(keyword.link).toMatchObject({
        targetId: w.keyword.cuid,
        targetLabel: "shoes",
        status: "active",
        expiresAt: "2026-07-22T12:00:00.000Z",
      });
      const group = await createShareLink(w.owner, "sl-project", {
        ...base,
        view: "serp_group",
        targetId: w.group.cuid,
      });
      expect(group.link).toMatchObject({
        targetId: w.group.cuid,
        targetLabel: "Footwear",
        expiresAt: null,
      });
    });
  });

  it("refuses targets of another project and mismatched targets", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      for (const [view, targetId] of [
        ["serp_keyword", w.foreignKeyword.cuid],
        ["serp_group", w.foreignGroup.cuid],
        ["serp_keyword", w.group.cuid],
      ] as const) {
        await expect(
          createShareLink(w.owner, "sl-project", { ...base, view, targetId }),
        ).rejects.toMatchObject({ statusCode: 404 });
      }
      await expect(
        createShareLink(w.owner, "sl-project", {
          ...base,
          view: "serp_keyword",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        createShareLink(w.owner, "sl-project", {
          ...base,
          targetId: w.keyword.cuid,
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(await db.select().from(projectShareLinks)).toEqual([]);
    });
  });

  it("is for the owner only", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      for (const [userId, statusCode] of [
        [w.editor, 403],
        [w.viewer, 403],
        [w.stranger, 404],
      ] as const) {
        await expect(
          listShareLinks(userId, "sl-project"),
        ).rejects.toMatchObject({ statusCode });
        await expect(
          createShareLink(userId, "sl-project", base),
        ).rejects.toMatchObject({ statusCode });
        await expect(
          revokeShareLink(userId, "sl-project", "x"),
        ).rejects.toMatchObject({ statusCode });
      }
    });
  });

  it("does not revoke another project's link", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const foreign = await makeProjectShareLink({ projectId: w.other.id });
      await expect(
        revokeShareLink(w.owner, "sl-project", foreign.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
      const [row] = await db
        .select()
        .from(projectShareLinks)
        .where(eq(projectShareLinks.id, foreign.id));
      expect(row!.revokedAt).toBeNull();
    });
  });

  it("revokes, and revoking again keeps the first time", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const link = await makeProjectShareLink({ projectId: w.project.id });
      const first = await revokeShareLink(
        w.owner,
        "sl-project",
        link.cuid,
        NOW,
      );
      expect(first.link.status).toBe("revoked");
      await revokeShareLink(w.owner, "sl-project", link.cuid, new Date());
      const [row] = await db.select().from(projectShareLinks);
      expect(row!.revokedAt).toEqual(NOW);
    });
  });

  it("lists open links first, then the last 20 ended ones", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const at = (minute: number) => new Date(NOW.getTime() - minute * 60_000);
      const open = await makeProjectShareLink({
        projectId: w.project.id,
        createdAt: at(1000),
      });
      const expired = await makeProjectShareLink({
        projectId: w.project.id,
        expiresAt: NOW,
        createdAt: at(1),
      });
      for (let i = 2; i < 25; i += 1) {
        await makeProjectShareLink({
          projectId: w.project.id,
          revokedAt: at(i),
          createdAt: at(i),
        });
      }
      /* Made long ago, ended just now: it must not fall off the list. */
      const old = await makeProjectShareLink({
        projectId: w.project.id,
        revokedAt: NOW,
        createdAt: at(5000),
      });
      const { links } = await listShareLinks(w.owner, "sl-project", NOW);
      expect(links).toHaveLength(21);
      expect(links[1]!.cuid).toBe(old.cuid);
      expect(links[0]).toMatchObject({ cuid: open.cuid, status: "active" });
      expect(links[2]).toMatchObject({ cuid: expired.cuid, status: "expired" });
      expect(links[3]!.status).toBe("revoked");
    });
  });

  it("caps open links at 50, ended ones not counted, also under concurrency", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      await makeProjectShareLink({ projectId: w.project.id, revokedAt: NOW });
      await makeProjectShareLink({
        projectId: w.project.id,
        expiresAt: new Date(NOW.getTime() - 1),
      });
      for (let i = 0; i < 47; i += 1) {
        await makeProjectShareLink({ projectId: w.project.id });
      }
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          createShareLink(w.owner, "sl-project", base, { now: NOW }),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
      for (const result of results) {
        if (result.status === "rejected") {
          expect(result.reason).toMatchObject({
            statusCode: 409,
            data: { code: "share_link_limit", limit: 50 },
          });
        }
      }
    });
  });

  it("goes with its keyword", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      await makeProjectShareLink({
        projectId: w.project.id,
        view: "serp_keyword",
        trackedKeywordId: w.keyword.id,
      });
      await db
        .delete(trackedKeywords)
        .where(eq(trackedKeywords.id, w.keyword.id));
      expect(await db.select().from(projectShareLinks)).toEqual([]);
    });
  });
});
