/* The read-only chip, settings form and write-only page: only what they wrap
   while teams are off (no role), and the viewer's version otherwise. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useProjectCapabilities } from "../../composables/useProjectCapabilities";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { findAll, mount, textOf } from "../../test/mount";
import { lockedReasonKey } from "../../utils/locked-reason";
import type { ProjectRole } from "../../../shared/utils/project-capabilities";

afterEach(() => vi.unstubAllGlobals());

const passThrough = sfcVue.defineComponent({
  setup:
    (_props, { slots }) =>
    () =>
      slots.default?.(),
});

async function render(file: string, role: ProjectRole | undefined) {
  vi.stubGlobal("useRoute", () => ({ params: { project: "p" }, query: {} }));
  vi.stubGlobal("useRequestHeaders", () => ({}));
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref({
      projects: [{ id: "p", name: "Shop", ownerName: "Olivia", role }],
    }),
  }));
  const component = await loadSfc(`app/components/app/${file}.vue`, {
    modules: {
      "~/composables/useProjectCapabilities": { useProjectCapabilities },
      "~/utils/locked-reason": { lockedReasonKey },
    },
    globals: {
      useI18n: () => ({ t: germanT }),
      useRoute: () => ({ params: { project: "p" } }),
      useLocalePath: () => (path: string) => path,
    },
    render: true,
  });
  const host = sfcVue.defineComponent({
    render: () =>
      sfcVue.h(component, null, {
        default: () => sfcVue.h("button", "Speichern"),
      }),
  });
  const root = mount(
    host,
    () => ({}),
    (app) => {
      for (const name of [
        "Popover",
        "PopoverTrigger",
        "PopoverContent",
        "RhCard",
      ]) {
        app.component(name, passThrough);
      }
      app.component("RhButton", passThrough);
      app.component("Icon", { render: () => null });
      app.config.warnHandler = () => {};
    },
  );
  return {
    text: textOf(root),
    tags: findAll(root, (node) => !node.tag.startsWith("#"))
      .map((node) => node.tag)
      .filter((tag) => tag !== "root"),
    disabled: findAll(root, (node) => node.tag === "fieldset").length > 0,
  };
}

describe.each([undefined, "owner", "editor"] as const)("as %s", (role) => {
  it("draws only the wrapped form and page", async () => {
    for (const file of ["ReadOnlyFields", "WriteOnlyPage"]) {
      expect((await render(file, role)).tags).toEqual(["button"]);
    }
  });

  it("draws no chip", async () => {
    expect((await render("ReadOnlyChip", role)).tags).toEqual([]);
  });
});

describe("as viewer", () => {
  it("shows the chip", async () => {
    expect((await render("ReadOnlyChip", "viewer")).text).toContain(
      "Nur Lesezugriff",
    );
  });

  it("disables the form and says why", async () => {
    const form = await render("ReadOnlyFields", "viewer");
    expect(form.disabled).toBe(true);
    expect(form.text).toContain("Dazu brauchst du die Rolle Bearbeiter.");
  });

  it("explains a write-only page instead of showing it", async () => {
    const page = await render("WriteOnlyPage", "viewer");
    expect(page.text).toContain("Dazu brauchst du die Rolle Bearbeiter.");
    expect(page.text).not.toContain("Speichern");
  });
});
