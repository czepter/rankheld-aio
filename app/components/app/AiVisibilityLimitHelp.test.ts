/* The way out of a limit that is too low (RANKH-133 15): an admin is sent
   where the binding limit is changed, everyone else reads whom to ask. */
import { describe, expect, it } from "vitest";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount } from "../../test/mount";

async function render({
  admin = true,
  project,
  adminLimit,
  limit,
}: {
  admin?: boolean;
  /** The project of the route; none on the account's own pages. */
  project?: string;
  /** What the server's spend answer carries for an admin. */
  adminLimit?: { binding: string | null; ownerId: string };
  limit?: "account" | "project";
}) {
  const spendCalls: string[] = [];
  const component = await loadSfc(
    "app/components/app/AiVisibilityLimitHelp.vue",
    {
      globals: {
        useAuth: () => ({
          isAdmin: vue.ref(admin),
          user: vue.ref({ id: "admin-1" }),
        }),
        useLocalePath: () => (to: string) => to,
        useRoute: () => ({ params: project ? { project } : {} }),
        useProjectSpend: (id: string) => {
          spendCalls.push(id);
          return { data: vue.ref(adminLimit ? { adminLimit } : {}) };
        },
      },
      render: true,
    },
  );
  const root = mount(
    component,
    () => (limit ? { limit } : {}),
    (app) => {
      app.config.globalProperties.$t = germanT as never;
      app.component("RhButton", {
        setup:
          (_props: unknown, { slots }: { slots: { default?: () => never } }) =>
          () =>
            vue.h("a", slots.default?.()),
      });
    },
  );
  const link = findAll(root, (node) => "data-change-limit" in node.props)[0];
  return {
    to: link?.props.to as string | undefined,
    asked: findAll(root, (node) => "data-ask-admin" in node.props).length,
    spendCalls,
  };
}

describe("AiVisibilityLimitHelp", () => {
  it("opens the owner in the user administration when the account cap binds", async () => {
    const { to } = await render({
      project: "p1",
      adminLimit: { binding: "account", ownerId: "owner-1" },
    });
    expect(to).toBe("/admin/users/owner-1");
  });

  it.each(["project", "instance", null])(
    "keeps the provider page when the %s limit binds",
    async (binding) => {
      const { to } = await render({
        project: "p1",
        adminLimit: { binding, ownerId: "owner-1" },
      });
      expect(to).toBe("/admin/dataforseo");
    },
  );

  it("keeps the provider page while the answer names no limit", async () => {
    expect((await render({ project: "p1" })).to).toBe("/admin/dataforseo");
  });

  it("opens the signed-in admin's own account on the account's cost page", async () => {
    const { to, spendCalls } = await render({ limit: "account" });
    expect(to).toBe("/admin/users/admin-1");
    expect(spendCalls).toEqual([]);
  });

  it("tells everyone else whom to ask and does not read the spend answer", async () => {
    const { to, asked, spendCalls } = await render({
      admin: false,
      project: "p1",
    });
    expect(to).toBeUndefined();
    expect(asked).toBe(1);
    expect(spendCalls).toEqual([]);
  });
});
