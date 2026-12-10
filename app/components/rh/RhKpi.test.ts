import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "RhKpi.vue"), "utf8");

describe("RhKpi", () => {
  it("cuts the line under a number only on wide screens", () => {
    const classes = /v-if="change"\s+class="([^"]*)"/.exec(source)?.[1] ?? "";

    expect(classes.split(" ")).toContain("xl:truncate");
    expect(classes.split(" ")).toContain("break-words");
    expect(classes.split(" ")).not.toContain("truncate");
    expect(source).toContain(':title="change"');
  });

  it("offers a pressed-state button only on a tile that can be picked", () => {
    const pick = readFileSync(
      resolve(import.meta.dirname, "RhKpiPick.vue"),
      "utf8",
    );

    expect(source).toMatch(/<RhKpiPick\s+v-if="selectable"/);
    expect(source).toMatch(/<span v-else[^>]*>\{\{ label \}\}<\/span>/);
    expect(pick).toContain('type="button"');
    expect(pick).toContain(':aria-pressed="pressed"');
    expect(pick).toContain(':aria-label="name"');
    expect(pick).toContain("focus-visible:after:outline-ring");
  });

  it("keeps the info button clickable above the stretched pick button", () => {
    expect(source).toMatch(/relative z-10[^"]*size-6/);
  });
});
