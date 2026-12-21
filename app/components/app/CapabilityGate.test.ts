/* What a role sees in place of an action, and that without a role (teams off)
   the gate draws nothing of its own. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useProjectCapabilities } from "../../composables/useProjectCapabilities";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { findAll, mount, textOf, type TestNode } from "../../test/mount";
import { lockedReasonKey } from "../../utils/locked-reason";
import type {
  Capability,
  ProjectRole,
} from "../../../shared/utils/project-capabilities";

afterEach(() => vi.unstubAllGlobals());

const passThrough = sfcVue.defineComponent({
  setup:
    (_props, { slots }) =>
    () =>
      slots.default?.(),
});

async function render(
  role: ProjectRole | undefined,
  capability: Capability,
  { iconOnly = false } = {},
) {
  vi.stubGlobal("useRoute", () => ({ params: { project: "p" }, query: {} }));
  vi.stubGlobal("useRequestHeaders", () => ({}));
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref({
      projects: [{ id: "p", name: "Shop", ownerName: "Olivia", role }],
    }),
  }));
  const globals = {
    useI18n: () => ({ t: germanT }),
    useId: () => "reason",
    computed: sfcVue.computed,
  };
  const locked = await loadSfc("app/components/app/LockedAction.vue", {
    modules: { "~/utils/locked-reason": { lockedReasonKey } },
    globals,
    render: true,
  });
  const gate = await loadSfc("app/components/app/CapabilityGate.vue", {
    modules: {
      "~/composables/useProjectCapabilities": { useProjectCapabilities },
    },
    globals,
    render: true,
  });
  const host = sfcVue.defineComponent({
    render: () =>
      sfcVue.h(
        gate,
        { capability, label: "Anlegen", iconOnly },
        { default: () => sfcVue.h("button", "Anlegen") },
      ),
  });
  return mount(
    host,
    () => ({}),
    (app) => {
      app.component("AppLockedAction", locked);
      app.component("Popover", passThrough);
      app.component("PopoverTrigger", passThrough);
      app.component("PopoverContent", passThrough);
      app.component("Icon", { render: () => null });
      app.config.warnHandler = () => {};
    },
  );
}

const buttons = (root: TestNode) =>
  findAll(root, (node) => node.tag === "button");
const elements = (root: TestNode) =>
  findAll(root, (node) => !node.tag.startsWith("#") && node.tag !== "root");

const CASES: [ProjectRole, Capability, string | null][] = [
  ["owner", "project.delete", null],
  ["owner", "members.manage", null],
  ["editor", "project.write", null],
  ["editor", "project.spend", null],
  ["editor", "project.delete", "Das kann nur der Besitzer."],
  ["editor", "google.connect", "Das kann nur der Besitzer."],
  ["viewer", "project.write", "Dazu brauchst du die Rolle Bearbeiter."],
  [
    "viewer",
    "project.spend",
    "Löst Kosten aus. Das kann nur ein Bearbeiter oder Besitzer.",
  ],
  ["viewer", "members.manage", "Das kann nur der Besitzer."],
];

describe("AppCapabilityGate", () => {
  it("draws only its content without a role, as with teams off", async () => {
    for (const capability of ["project.write", "project.delete"] as const) {
      const root = await render(undefined, capability);
      expect(elements(root)).toHaveLength(1);
      expect(buttons(root)).toHaveLength(1);
      expect(textOf(root)).toBe("Anlegen");
    }
  });

  it.each(CASES)("%s asking for %s", async (role, capability, sentence) => {
    const root = await render(role, capability);
    const [button] = buttons(root);
    expect(buttons(root)).toHaveLength(1);
    if (sentence === null) {
      expect(button!.props["aria-disabled"]).toBeUndefined();
      expect(elements(root)).toHaveLength(1);
      return;
    }
    /* Focusable and announced, not `disabled`. */
    expect(button!.props["aria-disabled"]).toBe("true");
    expect(button!.props.disabled).toBeUndefined();
    const reason = findAll(
      root,
      (node) => node.props.id === button!.props["aria-describedby"],
    );
    expect(textOf(reason[0]!)).toBe(sentence);
    expect(textOf(root)).toContain("Anlegen");
  });

  it("keeps the label as the name of a locked icon button", async () => {
    const root = await render("viewer", "project.write", { iconOnly: true });
    expect(textOf(buttons(root)[0]!)).toBe("Anlegen");
  });
});
