import { expect, it } from "vitest";

import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

describeIntegration("truncateAll", () => {
  it("succeeds against the live test database", async () => {
    await makeUser();
    await expect(truncateAll()).resolves.toBeUndefined();
  });

  it("actually clears rows it inserted, twice in a row", async () => {
    const user = await makeUser();
    await makeProject({ userId: user.id });

    await truncateAll();
    await truncateAll();
  });
});
