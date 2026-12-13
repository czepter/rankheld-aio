import { beforeEach, expect, it } from "vitest";

import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

const { getStartPageChecklist, saveStartPageChecklist } =
  await import("../checklist");

beforeEach(truncateAll);

describeIntegration("start page checklist", () => {
  it("starts unchecked and keeps what was ticked", async () => {
    const { id } = await makeUser();
    const project = await makeProject({ userId: id });

    const before = await getStartPageChecklist(id, project.cuid);
    expect(before.items.map((item) => item.checked)).toEqual([
      false,
      false,
      false,
    ]);

    await saveStartPageChecklist(id, project.cuid, ["clear_offer"]);
    await saveStartPageChecklist(id, project.cuid, [
      "about_with_photo",
      "clear_offer",
    ]);
    const after = await getStartPageChecklist(id, project.cuid);
    expect(after.items.filter((item) => item.checked).map((i) => i.id)).toEqual(
      ["clear_offer", "about_with_photo"],
    );
  });

  it("is not there for another user", async () => {
    const { id } = await makeUser();
    const project = await makeProject({ userId: id });
    const stranger = await makeUser();

    await expect(
      saveStartPageChecklist(stranger.id, project.cuid, []),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
