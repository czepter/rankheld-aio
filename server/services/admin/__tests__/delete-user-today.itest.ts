// RANKH-109, step 0: the state before account deletion was built.
// `projects.user_id`, `gsc_connections.user_id` and
// `project_gsc_properties.gsc_connection_id` have no ON DELETE action, so
// deleting the user row fails as soon as the account owns a project or a
// Search Console connection.

import { expect, it } from "vitest";

import { deleteUser } from "#server/services/admin/users";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const FOREIGN_KEY_VIOLATION = "23503";

describeIntegration("deleteUser before RANKH-109", () => {
  it("fails for an account that owns a project", async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "today-admin" });
      const target = await makeUser({ id: "today-owner" });
      await makeProject({ userId: target.id });

      await expect(deleteUser(target.id, "today-admin")).rejects.toMatchObject({
        cause: { code: FOREIGN_KEY_VIOLATION },
      });
    });
  });

  it("fails for an account with a Search Console connection", async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "today-admin-2" });
      const target = await makeUser({ id: "today-gsc" });
      const other = await makeUser({ id: "today-other" });
      const project = await makeProject({ userId: other.id });
      await makeGscProperty({ projectId: project.id, userId: target.id });

      await expect(
        deleteUser(target.id, "today-admin-2"),
      ).rejects.toMatchObject({ cause: { code: FOREIGN_KEY_VIOLATION } });
    });
  });
});
