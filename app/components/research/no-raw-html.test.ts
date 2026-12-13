/* Anchors, titles and addresses come from foreign pages (RANKH-55): nothing
   under the research screens may put markup into the page. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = [
  "app/components/research",
  "app/pages/project/[project]/research",
];
const RAW = /v-html|innerHTML|outerHTML|insertAdjacentHTML/;

const sources = ROOTS.flatMap((root) =>
  readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(vue|ts)$/.test(file) && !file.endsWith(".test.ts"))
    .map((file) => join(root, file)),
);

describe("research screens", () => {
  it("has sources to look at", () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  it.each(sources)("%s renders text only", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(RAW);
  });
});
