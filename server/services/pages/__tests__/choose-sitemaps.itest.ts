import * as repo from "#server/repositories/project-sitemap.repo";
import { chooseSitemapsToRead } from "#server/services/pages/discovery";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { it, expect } from "vitest";

const A = "https://example.com/sitemap.xml";
const B = "https://example.com/sitemap_index.xml";
const C = "https://example.com/extra.xml";

describeIntegration("chooseSitemapsToRead", () => {
  it("chooses what the crawler reads: usual ones minus ignored or removed, plus manual ones", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await repo.setState(project.id, B, "ignored");
      await repo.upsertManual(project.id, C);

      expect(await chooseSitemapsToRead(project.id, [A, B])).toEqual([A, C]);
      expect(await chooseSitemapsToRead(project.id, [A, B], [A, B])).toEqual([
        A,
      ]);

      await repo.setState(project.id, C, "removed");
      expect(await chooseSitemapsToRead(project.id, [A, B])).toEqual([A]);
    });
  });
});
