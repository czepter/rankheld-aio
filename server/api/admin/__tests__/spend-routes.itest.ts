import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  instanceSettings,
  providerCostDaily,
  user as userTable,
} from "#server/db/schema.postgres";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockSession(options: { id: string; admin?: boolean }) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({
    session: { id: "s" },
    user: { id: options.id, role: options.admin ? "admin" : "member" },
  });
}

async function makeAdmin() {
  await db.insert(userTable).values({
    id: "admin-1",
    name: "Admin",
    email: "admin@example.com",
    emailVerified: true,
    role: "admin",
  });
  await mockSession({ id: "admin-1", admin: true });
}

describeIntegration("spend settings and limits routes", () => {
  let getSettings: typeof import("#server/api/admin/settings.get").default;
  let patchSettings: typeof import("#server/api/admin/settings.patch").default;
  let putLimit: typeof import("#server/api/admin/projects/[cuid]/spend-limit.put").default;
  let getSpend: typeof import("#server/api/projects/[cuid]/spend.get").default;

  beforeAll(async () => {
    getSettings = (await import("#server/api/admin/settings.get")).default;
    patchSettings = (await import("#server/api/admin/settings.patch")).default;
    putLimit = (
      await import("#server/api/admin/projects/[cuid]/spend-limit.put")
    ).default;
    getSpend = (await import("#server/api/projects/[cuid]/spend.get")).default;
  });

  it("403s every admin route for a non-admin", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await mockSession({ id: owner.id });

      await expect(callEndpoint(getSettings)).rejects.toMatchObject({
        statusCode: 403,
      });
      await expect(
        callEndpoint(patchSettings, {
          method: "PATCH",
          body: { "spend.instanceDailyUsd": 5 },
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        callEndpoint(putLimit, {
          method: "PUT",
          params: { cuid: project.cuid },
          body: { monthlyUsd: 5 },
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  it("lists the settings whose stored value is invalid, with their default as the value", async () => {
    await withCleanDb(async () => {
      await makeAdmin();
      await db.insert(instanceSettings).values([
        { key: "spend.instanceDailyUsd", value: "twelve" },
        { key: "spend.adhocCeilingPercent", value: 70 },
      ]);

      const read = (await callEndpoint(getSettings)) as {
        values: Record<string, unknown>;
        invalid: string[];
      };

      expect(read.invalid).toEqual(["spend.instanceDailyUsd"]);
      expect(read.values["spend.instanceDailyUsd"]).toBeNull();
      expect(read.values["spend.adhocCeilingPercent"]).toBe(70);
    });
  });

  it("refuses an impossible list of AI searches and reads one as all", async () => {
    await withCleanDb(async () => {
      await makeAdmin();
      for (const engines of [
        [],
        ["chatgpt", "chatgpt"],
        ["chatgpt", "bing"],
        "chatgpt",
      ]) {
        await expect(
          callEndpoint(patchSettings, {
            method: "PATCH",
            body: { "aiVisibility.engines": engines },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
      await expect(
        callEndpoint(patchSettings, {
          method: "PATCH",
          body: { "aiVisibility.access": "members" },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });

      await updateInstanceSettings("admin-1", {
        "aiVisibility.engines": [],
        "aiVisibility.access": "members" as never,
      });
      expect(await callEndpoint(getSettings)).toMatchObject({
        values: {
          "aiVisibility.access": "off",
          "aiVisibility.engines": ["chatgpt", "gemini", "google_ai_mode"],
        },
        invalid: ["aiVisibility.access", "aiVisibility.engines"],
      });
    });
  });

  it("returns the defaults, patches a subset and rejects bad input", async () => {
    await withCleanDb(async () => {
      await makeAdmin();

      expect(await callEndpoint(getSettings)).toEqual({
        values: {
          "spend.instanceDailyUsd": null,
          "spend.instanceMonthlyUsd": null,
          "spend.projectMonthlyDefaultUsd": null,
          "spend.adhocCeilingPercent": 90,
          "spend.ownersSeeAmounts": true,
          "research.maxSavedKeywordsPerProject": 25_000,
          "research.serpPreview.maxReads": 3,
          "backlinks.enabled": false,
          "teams.enabled": false,
          "registration.inviteOnly": true,
          "analytics.connectForEveryone": false,
          "aiVisibility.access": "off",
          "aiVisibility.engines": ["chatgpt", "gemini", "google_ai_mode"],
        },
        invalid: [],
      });

      const patched = await callEndpoint(patchSettings, {
        method: "PATCH",
        body: {
          "spend.instanceDailyUsd": 12.5,
          "spend.ownersSeeAmounts": false,
        },
      });
      expect(patched.values).toMatchObject({
        "spend.instanceDailyUsd": 12.5,
        "spend.instanceMonthlyUsd": null,
        "spend.ownersSeeAmounts": false,
      });

      for (const body of [
        {},
        { "spend.unknown": 1 },
        { "spend.instanceDailyUsd": -1 },
        { "spend.instanceDailyUsd": 1.234 },
        { "spend.adhocCeilingPercent": 101 },
      ]) {
        await expect(
          callEndpoint(patchSettings, { method: "PATCH", body }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }

      // null puts a limit back to "no limit"
      const cleared = await callEndpoint(patchSettings, {
        method: "PATCH",
        body: { "spend.instanceDailyUsd": null },
      });
      expect(cleared.values).toMatchObject({ "spend.instanceDailyUsd": null });
    });
  });

  it("sets, clears and inherits a project limit", async () => {
    await withCleanDb(async () => {
      await makeAdmin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await callEndpoint(patchSettings, {
        method: "PATCH",
        body: { "spend.projectMonthlyDefaultUsd": 7 },
      });
      const put = (monthlyUsd: unknown) =>
        callEndpoint(putLimit, {
          method: "PUT",
          params: { cuid: project.cuid },
          body: { monthlyUsd },
        });

      expect(await put(3.5)).toMatchObject({
        limit: { limitUsd: 3.5, source: "own" },
      });
      expect(await put(null)).toMatchObject({
        limit: { limitUsd: null, source: "none" },
      });
      expect(await put("inherit")).toMatchObject({
        limit: { limitUsd: 7, source: "default" },
      });
      await expect(put(-1)).rejects.toMatchObject({ statusCode: 400 });
      await expect(put("never")).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        callEndpoint(putLimit, {
          method: "PUT",
          params: { cuid: "does-not-exist" },
          body: { monthlyUsd: 1 },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("shows an owner their own state and amounts, and hides them when the operator says so", async () => {
    await withCleanDb(async () => {
      await makeAdmin();
      const owner = await makeUser();
      const stranger = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await callEndpoint(patchSettings, {
        method: "PATCH",
        body: { "spend.projectMonthlyDefaultUsd": 10 },
      });
      await db.insert(providerCostDaily).values({
        day: new Date().toISOString().slice(0, 10),
        projectId: project.id,
        provider: "dataforseo",
        feature: "rank_tracking",
        chargedUsd: 8.5,
        calls: 1,
      });
      const read = (id: string) =>
        mockSession({ id }).then(() =>
          callEndpoint(getSpend, { params: { cuid: project.cuid } }),
        );

      expect(await read(owner.id)).toMatchObject({
        state: "warning",
        scope: "project_month",
        monthSpentUsd: 8.5,
        monthLimitUsd: 10,
        skips: [],
      });

      await mockSession({ id: "admin-1", admin: true });
      await callEndpoint(patchSettings, {
        method: "PATCH",
        body: { "spend.ownersSeeAmounts": false },
      });
      const hidden = await read(owner.id);
      expect(hidden).toMatchObject({
        state: "warning",
        monthSpentUsd: null,
        monthLimitUsd: null,
      });
      expect(JSON.stringify(hidden)).not.toContain("8.5");

      await expect(read(stranger.id)).rejects.toMatchObject({
        statusCode: 404,
      });
    });
  });

  it("shows an owner `reached` for an instance limit without any amount", async () => {
    await withCleanDb(async () => {
      await makeAdmin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await callEndpoint(patchSettings, {
        method: "PATCH",
        body: { "spend.instanceDailyUsd": 0 },
      });
      const { spendSkips } = await import("#server/db/schema.postgres");
      await db.insert(spendSkips).values({
        projectId: project.id,
        feature: "rank_tracking",
        scope: "instance_day",
        periodStart: `${new Date().toISOString().slice(0, 8)}01`,
        units: 4,
      });
      await mockSession({ id: owner.id });

      const spend = await callEndpoint<{
        state: string;
        scope: string;
        skips: { units: number; scope: string }[];
      }>(getSpend, { params: { cuid: project.cuid } });

      expect(spend).toMatchObject({ state: "reached", scope: "instance_day" });
      expect(spend.skips).toMatchObject([
        { feature: "rank_tracking", scope: "instance_day", units: 4 },
      ]);
      // No instance amount anywhere in the owner's answer.
      expect(JSON.stringify(spend)).not.toMatch(/instance[A-Z]/);
    });
  });
});
