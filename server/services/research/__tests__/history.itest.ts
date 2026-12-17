import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "#server/db";
import { researchSearches, user } from "#server/db/schema.postgres";
import { asSystem } from "#server/services/context";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { RESEARCH_SEARCH_KINDS } from "~~/shared/types/research-history";

const { recordSearch, listSearches } = await import("../history");
const { listResearchSearches } = await import("../keyword-research");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");

describeIntegration("the shared research history", () => {
  describe.each(["keyword_ideas", "domain"] as const)("kind %s", (kind) => {
    it("adds the cost of every run of the same search exactly once", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({ userId: owner.id });
        const write = (costUsd: number, resultRows?: number) =>
          recordSearch({
            projectId: project.id,
            actor: owner.id,
            kind,
            params: { q: "same", view: costUsd },
            identity: { q: "same" },
            label: "same",
            resultRows,
            costUsd,
          });

        const first = await write(0.1, 40);
        const again = await write(0, 40);
        const retry = await write(0.05, 41);

        expect(again.cuid).toBe(first.cuid);
        expect(retry.cuid).toBe(first.cuid);
        const rows = await db.select().from(researchSearches);
        expect(rows).toHaveLength(1);
        // 0.1 + 0 + 0.05, not 0.05 and not 0.2 (one add per run).
        expect(rows[0]!.costUsd).toBeCloseTo(0.15, 10);
        expect(rows[0]!.resultRows).toBe(41);
        expect(rows[0]!.params).toEqual({ q: "same", view: 0.05 });
      });
    });

    it("keeps the row count when a run leaves it out, and starts at 0 for a new row", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({ userId: owner.id });
        const base = {
          projectId: project.id,
          actor: owner.id,
          kind,
          params: { q: "x" },
          label: "x",
        };

        await recordSearch({ ...base, costUsd: 0.012 });
        expect((await db.select().from(researchSearches))[0]).toMatchObject({
          resultRows: 0,
        });
        await recordSearch({ ...base, resultRows: 12, costUsd: 0 });
        await recordSearch({ ...base, costUsd: 0.012 });

        const [row] = await db.select().from(researchSearches);
        expect(row).toMatchObject({ resultRows: 12 });
        expect(row!.costUsd).toBeCloseTo(0.024, 10);
      });
    });
  });

  it("keeps searches of different kinds apart, whatever their identity", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      for (const kind of RESEARCH_SEARCH_KINDS) {
        await recordSearch({
          projectId: project.id,
          actor: owner.id,
          kind,
          params: { q: "a" },
          label: "a",
          costUsd: 1,
        });
      }
      const rows = await db.select().from(researchSearches);
      expect(rows).toHaveLength(RESEARCH_SEARCH_KINDS.length);
      expect(rows.every((row) => row.costUsd === 1)).toBe(true);
    });
  });

  describe("the cost of a search", () => {
    const setOwnersSeeAmounts = async (adminId: string, value: boolean) =>
      updateInstanceSettings(adminId, {
        "spend.ownersSeeAmounts": value,
      } as never);

    it("is shown to a user only while users see amounts, and always to the system, for every kind; an admin on the product pages is a user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const admin = await makeUser({ id: "history-admin" });
        await db
          .update(user)
          .set({ role: "admin" })
          .where(eq(user.id, admin.id));
        const project = await makeProject({ userId: owner.id });
        const adminProject = await makeProject({ userId: admin.id });
        for (const p of [project, adminProject]) {
          for (const kind of RESEARCH_SEARCH_KINDS) {
            await recordSearch({
              projectId: p.id,
              actor: asSystem("test"),
              kind,
              params: {
                q: kind,
                seeds: ["a"],
                locationCode: 1,
                languageCode: "de",
              },
              label: kind,
              costUsd: 0.25,
            });
          }
        }
        const costs = async (
          actor: string | ReturnType<typeof asSystem>,
          cuid: string,
        ) =>
          Promise.all(
            RESEARCH_SEARCH_KINDS.map(async (kind) =>
              (await listSearches(actor, cuid, kind)).map((s) => s.costUsd),
            ),
          );
        const every = (value: number | null) =>
          RESEARCH_SEARCH_KINDS.map(() => [value]);

        await setOwnersSeeAmounts(admin.id, true);
        expect(await costs(owner.id, project.cuid)).toEqual(every(0.25));

        await setOwnersSeeAmounts(admin.id, false);
        expect(await costs(owner.id, project.cuid)).toEqual(every(null));
        expect(await costs(asSystem("admin tool"), project.cuid)).toEqual(
          every(0.25),
        );
        // An instance admin on the product's pages reads units like a user.
        expect(await costs(admin.id, adminProject.cuid)).toEqual(every(null));
      });
    });

    it("is hidden in the keyword list as well", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const admin = await makeUser({ id: "history-admin-2" });
        await db
          .update(user)
          .set({ role: "admin" })
          .where(eq(user.id, admin.id));
        const project = await makeProject({ userId: owner.id });
        await recordSearch({
          projectId: project.id,
          actor: owner.id,
          kind: "keyword_ideas",
          params: {
            seeds: ["hotel"],
            locationCode: 2276,
            languageCode: "de",
            limit: 150,
            source: "auto",
            clickstream: false,
            groupVariants: false,
          },
          label: "hotel",
          costUsd: 0.4,
        });

        await setOwnersSeeAmounts(admin.id, true);
        expect(
          (await listResearchSearches(owner.id, project.cuid)).map(
            (s) => s.costUsd,
          ),
        ).toEqual([0.4]);

        await setOwnersSeeAmounts(admin.id, false);
        expect(
          (await listResearchSearches(owner.id, project.cuid)).map(
            (s) => s.costUsd,
          ),
        ).toEqual([null]);
        expect(
          (await listResearchSearches(asSystem("admin"), project.cuid)).map(
            (s) => s.costUsd,
          ),
        ).toEqual([0.4]);
      });
    });
  });
});
