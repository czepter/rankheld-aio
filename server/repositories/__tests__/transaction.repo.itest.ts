import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { inTransaction } from "../transaction.repo";

async function projectWithName(name: string) {
  const owner = await makeUser();
  const { id } = await makeProject({ userId: owner.id });
  await rename(id, name);
  return id;
}

const rename = (id: number, name: string) =>
  db.update(projects).set({ name }).where(eq(projects.id, id));

async function nameOf(id: number) {
  const [row] = await db
    .select({ name: projects.name })
    .from(projects)
    .where(eq(projects.id, id));
  return row?.name;
}

describeIntegration("nested transactions", () => {
  it("see what the outer one wrote and are undone with it", async () => {
    await withCleanDb(async () => {
      const id = await projectWithName("before");

      await expect(
        inTransaction(async () => {
          await rename(id, "outer");
          await inTransaction(async () => {
            expect(await nameOf(id)).toBe("outer");
            await rename(id, "inner");
          });
          expect(await nameOf(id)).toBe("inner");
          throw new Error("outer fails");
        }),
      ).rejects.toThrow("outer fails");

      expect(await nameOf(id)).toBe("before");
    });
  });

  it("leave the outer writes alone when only the inner one fails", async () => {
    await withCleanDb(async () => {
      const id = await projectWithName("before");

      await inTransaction(async () => {
        await rename(id, "outer");
        await expect(
          inTransaction(async () => {
            await rename(id, "inner");
            throw new Error("inner fails");
          }),
        ).rejects.toThrow("inner fails");
      });

      expect(await nameOf(id)).toBe("outer");
    });
  });
});
