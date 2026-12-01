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
});
