import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as kpiSelect from "../../utils/kpi-select";
import * as rhDelta from "~~/shared/utils/rh-delta";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";

const source = readFileSync(resolve(import.meta.dirname, "RhKpi.vue"), "utf8");

describe("RhKpi", () => {
  it("cuts the line under a number only on wide screens", () => {
    const classes = /v-if="change"\s+class="([^"]*)"/.exec(source)?.[1] ?? "";

    expect(classes.split(" ")).toContain("xl:truncate");
    expect(classes.split(" ")).toContain("break-words");
    expect(classes.split(" ")).not.toContain("truncate");
    expect(source).toContain(':title="change"');
  });

  it("offers an expand button only on a tile that can be picked", () => {
    const pick = readFileSync(
      resolve(import.meta.dirname, "RhKpiPick.vue"),
      "utf8",
    );

    expect(source).toMatch(/<RhKpiPick\s+v-if="selectable"/);
    expect(source).toMatch(/<span v-else[^>]*>\{\{ label \}\}<\/span>/);
    expect(pick).toContain('type="button"');
    expect(pick).toContain(':aria-expanded="pressed"');
    expect(pick).toContain(':aria-label="name"');
    expect(pick).toContain("focus-visible:after:outline-ring");
  });

  it("keeps the info button clickable above the stretched pick button", () => {
    expect(source).toMatch(/relative z-10[^"]*size-6/);
  });

  async function render(
    props: Record<string, unknown>,
    slots: Record<string, () => string> = {},
  ) {
    const kpi = await loadSfc("app/components/rh/RhKpi.vue", {
      modules: {
        "~/utils/kpi-select": kpiSelect,
        "~~/shared/utils/rh-delta": rhDelta,
      },
      globals: { useI18n: () => ({ t: germanT }) },
      render: true,
    });
    const app = vue.createSSRApp({
      render: () => vue.h(kpi, props, slots),
    });
    for (const name of [
      "RhKpiPick",
      "Popover",
      "PopoverTrigger",
      "PopoverContent",
      "Icon",
    ]) {
      app.component(name, { render: () => null });
    }
    return renderToString(app);
  }

  it("colours the number on request and lets a page write the note", async () => {
    const html = await render(
      { label: "Lighthouse", value: "58", valueClass: "text-orange" },
      { note: () => "Desktop 84" },
    );
    expect(html).toMatch(/<dd[^>]*text-orange[^>]*>\s*58/);
    expect(html).not.toContain('text-fg"');
    expect(html).toContain("Desktop 84");
    expect(await render({ label: "A", value: "1" })).toMatch(
      /<dd[^>]*text-fg[^>]*>\s*1/,
    );
  });

  it("keeps the height of the change line on request, so notes line up", async () => {
    const plain = await render({ label: "A", value: "–", note: "n" });
    expect(plain).not.toContain("min-h-[19px]");
    const reserved = await render({
      label: "A",
      value: "–",
      note: "n",
      reserveChange: true,
    });
    expect(reserved).toContain("min-h-[19px]");
    expect(reserved.indexOf("min-h-[19px]")).toBeLessThan(
      reserved.indexOf(">n<"),
    );
    const changed = await render({
      label: "A",
      value: "1",
      change: "+1",
      reserveChange: true,
    });
    expect(changed).not.toContain("min-h-[19px]");
    expect(changed).toContain("+1");
  });
});
