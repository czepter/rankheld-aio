/* RANKH-133 3: after an action on a question the page sends the keyboard back
   to that question, to its menu, or to its link where there is no menu. */
import { describe, expect, it } from "vitest";

import { question } from "../../test/ai-visibility-screen";
import { focusProbe } from "../../test/focus-probe";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount, settle } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as aiVisibility from "../../utils/ai-visibility";

const box = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

async function render(canWrite: boolean) {
  const table = await loadSfc("app/components/app/AiVisibilityTable.vue", {
    modules: { vue, "~/utils/ai-visibility": aiVisibility },
    globals: {
      computed: vue.computed,
      useI18n: () => ({ t: germanT }),
      useLocalePath: () => (to: string) => to,
      useProjectCapabilities: () => ({ can: () => canWrite }),
    },
    render: true,
  });
  const exposed = vue.ref<{ focusQuestion: (cuid: string) => boolean }>();
  const rows = [
    question("q1", "Erste Frage zum Fotografen in Jena?"),
    question("q2", "Zweite Frage zum Fotografen in Jena?", "paused"),
  ].map((item) => ({ question: item, cells: {} }));
  const root = mount(
    table,
    () => ({
      ref: exposed,
      projectId: "p1",
      rows,
      engines: ["chatgpt"],
      nextRun: "2026-12-28",
      latestPeriod: null,
      activeNow: 1,
      maxActive: 10,
    }),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      for (const name of [
        "DropdownMenu",
        "DropdownMenuTrigger",
        "DropdownMenuContent",
        "DropdownMenuItem",
        "RhChip",
      ]) {
        app.component(name, box("div"));
      }
      app.component("AppAiVisibilityResult", { render: () => null });
      app.component("AppAiVisibilityResume", { render: () => null });
    },
  );
  await settle();
  const probe = focusProbe();
  for (const node of findAll(
    root,
    (entry) => entry.tag === "button" || entry.tag === "a",
  )) {
    probe.watchNode(node);
  }
  return { focus: (cuid: string) => exposed.value!.focusQuestion(cuid), probe };
}

describe("AI visibility table: focus on a question", () => {
  it("puts the keyboard on the menu of that question", async () => {
    const page = await render(true);
    expect(page.focus("q2")).toBe(true);
    expect(page.probe.focused).toEqual(["button"]);
  });

  it("uses the link where there is no menu", async () => {
    const page = await render(false);
    expect(page.focus("q1")).toBe(true);
    expect(page.probe.focused).toEqual(["Erste Frage zum Fotografen in Jena?"]);
  });

  it("reports a question that is not in the table", async () => {
    const page = await render(true);
    expect(page.focus("gone")).toBe(false);
    expect(page.probe.focused).toEqual([]);
  });
});
