import { describe, expect, it } from "vitest";
import { openCreatedProject } from "./open-created-project";

/* A project list that only learns of the new project when it is reloaded, as
   the shared one does. */
function sharedList(reloadWorks: boolean) {
  let ids = ["old"];
  const opened: Array<{ fullLoad: boolean; listed: boolean }> = [];

  return {
    opened,
    run: () =>
      openCreatedProject({
        reloadProjects: async () => {
          await Promise.resolve();
          if (reloadWorks) ids = ["old", "new"];
        },
        isListed: () => ids.includes("new"),
        open: ({ fullLoad }) => {
          opened.push({ fullLoad, listed: ids.includes("new") });
        },
      }),
  };
}

describe("opening a newly created project", () => {
  it("opens it only once the list holds it", async () => {
    const list = sharedList(true);

    await list.run();

    expect(list.opened).toEqual([{ fullLoad: false, listed: true }]);
  });

  it("loads the page in full when the reload brought nothing", async () => {
    const list = sharedList(false);

    await list.run();

    expect(list.opened).toEqual([{ fullLoad: true, listed: false }]);
  });
});
